use serde::{Deserialize, Serialize};

use crate::chunking::chunk_text;
use crate::detector::{dedupe_overlaps_pub, Engine, Finding, ScanReport};
use crate::llm::{llm_scan, LlmConfig};
use crate::rules::RuleSpec;

#[derive(Debug, Default, Clone, Serialize, Deserialize)]
pub struct ScanOptions {
    /// Replace built-in rules entirely with these. Mutually exclusive with `extra_rules`.
    #[serde(default)]
    pub rules: Option<Vec<RuleSpec>>,
    /// Append these rules on top of built-ins.
    #[serde(default)]
    pub extra_rules: Option<Vec<RuleSpec>>,
    /// Optional LLM augmentation. If present, the agent calls the LLM for entities
    /// the regex layer typically can't catch (names, addresses, prose-embedded secrets).
    #[serde(default)]
    pub llm: Option<LlmConfig>,
    #[serde(default)]
    pub redact: bool,
    /// When set, the LLM input is split into overlapping chunks of this many
    /// chars before being sent. Required for small-context-window models
    /// (~4-8K tokens) to handle multi-page documents. `None` or `Some(0)` →
    /// single LLM call over the entire input.
    #[serde(default)]
    pub chunk_chars: Option<usize>,
    /// Minimum character overlap between adjacent chunks. Defaults to 200 when
    /// `chunk_chars` is set. Helps catch entities that straddle chunk cuts.
    #[serde(default)]
    pub chunk_overlap: Option<usize>,
}

pub struct Agent {
    engine: Engine,
}

impl Agent {
    pub fn new(opts: &ScanOptions) -> Result<Self, String> {
        let engine = match opts.rules.clone() {
            Some(rules) => Engine::with_rules(rules).map_err(|e| e.to_string())?,
            None => {
                let mut e = Engine::with_builtin();
                if let Some(extras) = opts.extra_rules.clone() {
                    e.extend(extras).map_err(|err| err.to_string())?;
                }
                e
            }
        };
        Ok(Self { engine })
    }

    pub fn scan_rules(&self, text: &str) -> Vec<Finding> {
        self.engine.scan(text)
    }

    pub async fn scan(&self, text: &str, opts: &ScanOptions) -> Result<ScanReport, String> {
        let mut findings = self.engine.scan(text);
        if let Some(cfg) = opts.llm.as_ref() {
            let chunked_findings = run_llm_chunked(text, cfg, opts).await?;
            findings.extend(chunked_findings);
            // Re-dedupe: chunked LLM calls may report the same entity from
            // overlap regions, and a labeled regex match may now subsume
            // a gazetteer-style LLM match.
            dedupe_overlaps_pub(&mut findings);
        }
        findings.sort_by_key(|f| (f.start, f.end));
        let redacted = if opts.redact {
            self.engine.redact(text, &findings)
        } else {
            String::new()
        };
        Ok(ScanReport { findings, redacted })
    }

    pub fn redact(&self, text: &str, findings: &[Finding]) -> String {
        self.engine.redact(text, findings)
    }

    pub fn rule_specs(&self) -> Vec<RuleSpec> {
        self.engine.rule_specs()
    }
}

async fn run_llm_chunked(
    text: &str,
    cfg: &LlmConfig,
    opts: &ScanOptions,
) -> Result<Vec<Finding>, String> {
    let chunks = match opts.chunk_chars {
        Some(n) if n > 0 => chunk_text(text, n, opts.chunk_overlap.unwrap_or(200)),
        _ => return llm_scan_single(text, cfg).await,
    };

    let mut all = Vec::new();
    for chunk in chunks {
        let mut local = llm_scan_single(&chunk.text, cfg).await?;
        for f in local.iter_mut() {
            // Anchor returned chunk-local offsets back into the global text.
            f.start += chunk.start;
            f.end += chunk.start;
        }
        all.extend(local);
    }
    Ok(all)
}

async fn llm_scan_single(text: &str, cfg: &LlmConfig) -> Result<Vec<Finding>, String> {
    llm_scan(text, cfg).await.map_err(|e| format!("llm: {}", e))
}
