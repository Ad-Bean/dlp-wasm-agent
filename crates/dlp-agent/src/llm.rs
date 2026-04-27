use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use thiserror::Error;
use wasm_bindgen::prelude::*;
use wasm_bindgen::JsCast;
use wasm_bindgen_futures::JsFuture;
use web_sys::{Headers, Request, RequestInit, RequestMode, Response};

use crate::detector::{Finding, FindingSource};
use crate::rules::Severity;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Provider {
    Openai,
    Anthropic,
    Ollama,
    /// Any OpenAI-compatible endpoint (LM Studio, vLLM, llama.cpp server, etc.)
    OpenaiCompatible,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LlmConfig {
    pub provider: Provider,
    pub model: String,
    /// Required for hosted providers; ignored for local Ollama unless the user has
    /// fronted it with an auth proxy.
    #[serde(default)]
    pub api_key: Option<String>,
    /// Override base URL. Useful for local Ollama (default http://localhost:11434)
    /// or any OpenAI-compatible server.
    #[serde(default)]
    pub base_url: Option<String>,
    #[serde(default)]
    pub temperature: Option<f32>,
    #[serde(default)]
    pub max_tokens: Option<u32>,
    /// Override the default DLP system prompt entirely. The TS UI builds this
    /// from category toggles + free-text custom instructions and passes it
    /// through; if `None`, we fall back to the hardcoded default below.
    #[serde(default)]
    pub system_prompt: Option<String>,
}

fn system_prompt(cfg: &LlmConfig) -> &str {
    cfg.system_prompt.as_deref().unwrap_or(SYSTEM_PROMPT)
}

#[derive(Debug, Error)]
pub enum LlmError {
    #[error("network error: {0}")]
    Network(String),
    #[error("provider returned status {status}: {body}")]
    Status { status: u16, body: String },
    #[error("response parse error: {0}")]
    Parse(String),
}

impl From<LlmError> for JsValue {
    fn from(e: LlmError) -> Self {
        JsValue::from_str(&e.to_string())
    }
}

/// Raw LLM finding shape. We keep it loose because models are unreliable about
/// honoring strict schemas — we re-anchor offsets against the source text
/// ourselves rather than trusting the model.
#[derive(Debug, Deserialize)]
struct RawLlmFinding {
    #[serde(default)]
    label: String,
    #[serde(default)]
    text: String,
    #[serde(default)]
    severity: Option<String>,
    #[serde(default)]
    rule_id: Option<String>,
}

const SYSTEM_PROMPT: &str = r#"You are a data loss prevention (DLP) classifier.
Given a text snippet, identify any sensitive entities that are NOT typically caught by simple regex rules: names, addresses, medical info, financial details described in prose, secrets embedded in narrative text, internal project codenames, etc.
Respond with strict JSON only — no prose, no code fences:
{"findings":[{"label":"<entity type>","text":"<the exact substring from the input>","severity":"low|medium|high|critical","rule_id":"<short_snake_case_id>"}]}
If nothing is found, return {"findings":[]}.
Rules:
- "text" MUST be an exact substring of the input. Do not paraphrase.
- Do not flag entities that are obviously fictitious examples (e.g. john@example.com).
- Prefer fewer high-precision findings over many low-precision ones."#;

pub async fn llm_scan(text: &str, cfg: &LlmConfig) -> Result<Vec<Finding>, LlmError> {
    let body_text = call_provider(text, cfg).await?;
    let raw = parse_findings_json(&body_text)?;
    Ok(anchor_findings(text, raw))
}

async fn call_provider(text: &str, cfg: &LlmConfig) -> Result<String, LlmError> {
    let prompt = system_prompt(cfg);
    let (url, body, auth_header) = match cfg.provider {
        Provider::Openai | Provider::OpenaiCompatible => {
            let base = cfg.base_url.as_deref().unwrap_or(match cfg.provider {
                Provider::Openai => "https://api.openai.com",
                _ => "http://localhost:8000",
            });
            let url = format!("{}/v1/chat/completions", base.trim_end_matches('/'));
            let body = json!({
                "model": cfg.model,
                "temperature": cfg.temperature.unwrap_or(0.0),
                "max_tokens": cfg.max_tokens.unwrap_or(1024),
                "response_format": {"type": "json_object"},
                "messages": [
                    {"role": "system", "content": prompt},
                    {"role": "user", "content": text},
                ],
            });
            let auth = cfg
                .api_key
                .as_ref()
                .map(|k| ("Authorization".to_string(), format!("Bearer {}", k)));
            (url, body, auth)
        }
        Provider::Anthropic => {
            let base = cfg
                .base_url
                .as_deref()
                .unwrap_or("https://api.anthropic.com");
            let url = format!("{}/v1/messages", base.trim_end_matches('/'));
            let body = json!({
                "model": cfg.model,
                "max_tokens": cfg.max_tokens.unwrap_or(1024),
                "temperature": cfg.temperature.unwrap_or(0.0),
                "system": prompt,
                "messages": [{"role": "user", "content": text}],
            });
            let auth = cfg
                .api_key
                .as_ref()
                .map(|k| ("x-api-key".to_string(), k.clone()));
            (url, body, auth)
        }
        Provider::Ollama => {
            let base = cfg
                .base_url
                .as_deref()
                .unwrap_or("http://localhost:11434");
            let url = format!("{}/api/chat", base.trim_end_matches('/'));
            let body = json!({
                "model": cfg.model,
                "stream": false,
                "format": "json",
                "options": {"temperature": cfg.temperature.unwrap_or(0.0)},
                "messages": [
                    {"role": "system", "content": prompt},
                    {"role": "user", "content": text},
                ],
            });
            (url, body, None)
        }
    };

    let response_json = http_post_json(&url, &body, auth_header.as_ref()).await?;

    // Extract assistant text from each provider's response shape.
    let content = match cfg.provider {
        Provider::Openai | Provider::OpenaiCompatible => response_json
            .pointer("/choices/0/message/content")
            .and_then(Value::as_str)
            .map(str::to_string),
        Provider::Anthropic => response_json
            .pointer("/content/0/text")
            .and_then(Value::as_str)
            .map(str::to_string),
        Provider::Ollama => response_json
            .pointer("/message/content")
            .and_then(Value::as_str)
            .map(str::to_string),
    };

    content.ok_or_else(|| LlmError::Parse("missing assistant content".into()))
}

async fn http_post_json(
    url: &str,
    body: &Value,
    auth_header: Option<&(String, String)>,
) -> Result<Value, LlmError> {
    let opts = RequestInit::new();
    opts.set_method("POST");
    opts.set_mode(RequestMode::Cors);
    let body_str = serde_json::to_string(body).map_err(|e| LlmError::Parse(e.to_string()))?;
    opts.set_body(&JsValue::from_str(&body_str));

    let request = Request::new_with_str_and_init(url, &opts)
        .map_err(|e| LlmError::Network(jsval_to_string(&e)))?;
    let headers: Headers = request.headers();
    headers
        .set("content-type", "application/json")
        .map_err(|e| LlmError::Network(jsval_to_string(&e)))?;
    if let Some((k, v)) = auth_header {
        headers
            .set(k, v)
            .map_err(|e| LlmError::Network(jsval_to_string(&e)))?;
    }
    // Anthropic also requires a version header.
    if let Some((k, _)) = auth_header {
        if k == "x-api-key" {
            headers
                .set("anthropic-version", "2023-06-01")
                .map_err(|e| LlmError::Network(jsval_to_string(&e)))?;
            // Browser CORS: required to allow direct calls from a browser. Users
            // who don't want this can route through a server-side proxy and skip
            // setting api_key, providing base_url instead.
            let _ = headers.set("anthropic-dangerous-direct-browser-access", "true");
        }
    }

    let window = web_sys::window().ok_or_else(|| LlmError::Network("no window".into()))?;
    let resp_value = JsFuture::from(window.fetch_with_request(&request))
        .await
        .map_err(|e| LlmError::Network(jsval_to_string(&e)))?;
    let response: Response = resp_value
        .dyn_into()
        .map_err(|_| LlmError::Network("bad response object".into()))?;

    let status = response.status();
    let text_promise = response
        .text()
        .map_err(|e| LlmError::Network(jsval_to_string(&e)))?;
    let text_val = JsFuture::from(text_promise)
        .await
        .map_err(|e| LlmError::Network(jsval_to_string(&e)))?;
    let body_text = text_val.as_string().unwrap_or_default();

    if !(200..300).contains(&status) {
        return Err(LlmError::Status {
            status,
            body: body_text,
        });
    }

    serde_json::from_str(&body_text).map_err(|e| LlmError::Parse(e.to_string()))
}

fn jsval_to_string(v: &JsValue) -> String {
    v.as_string()
        .or_else(|| js_sys::JSON::stringify(v).ok().and_then(|s| s.as_string()))
        .unwrap_or_else(|| "<unstringifiable JsValue>".to_string())
}

fn parse_findings_json(content: &str) -> Result<Vec<RawLlmFinding>, LlmError> {
    // Tolerate models that wrap JSON in code fences despite instructions.
    let trimmed = strip_code_fences(content.trim());
    let v: Value = serde_json::from_str(trimmed).map_err(|e| LlmError::Parse(e.to_string()))?;
    let arr = v
        .get("findings")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let mut out = Vec::with_capacity(arr.len());
    for item in arr {
        if let Ok(f) = serde_json::from_value::<RawLlmFinding>(item) {
            out.push(f);
        }
    }
    Ok(out)
}

fn strip_code_fences(s: &str) -> &str {
    let s = s.strip_prefix("```json").unwrap_or(s);
    let s = s.strip_prefix("```").unwrap_or(s);
    s.strip_suffix("```").unwrap_or(s).trim()
}

fn parse_severity(s: Option<&str>) -> Severity {
    match s.map(|x| x.to_ascii_lowercase()).as_deref() {
        Some("critical") => Severity::Critical,
        Some("high") => Severity::High,
        Some("medium") => Severity::Medium,
        _ => Severity::Low,
    }
}

/// Map LLM-reported "text" substrings back to byte offsets in the original input.
/// Skip findings we can't anchor — never invent positions.
fn anchor_findings(haystack: &str, raw: Vec<RawLlmFinding>) -> Vec<Finding> {
    let mut findings = Vec::with_capacity(raw.len());
    for r in raw {
        if r.text.is_empty() {
            continue;
        }
        let Some(start) = haystack.find(&r.text) else {
            continue;
        };
        let end = start + r.text.len();
        findings.push(Finding {
            rule_id: r
                .rule_id
                .clone()
                .unwrap_or_else(|| sanitize_rule_id(&r.label)),
            label: if r.label.is_empty() {
                "LLM-detected sensitive entity".to_string()
            } else {
                r.label
            },
            severity: parse_severity(r.severity.as_deref()),
            start,
            end,
            matched: r.text,
            source: FindingSource::Llm,
        });
    }
    findings
}

fn sanitize_rule_id(label: &str) -> String {
    let s: String = label
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() {
                c.to_ascii_lowercase()
            } else {
                '_'
            }
        })
        .collect();
    if s.is_empty() {
        "llm_finding".to_string()
    } else {
        format!("llm_{}", s)
    }
}
