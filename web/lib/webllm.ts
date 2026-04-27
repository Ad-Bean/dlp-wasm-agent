"use client";

// Web-LLM provider: runs Qwen / Llama / Gemma small-instruct models entirely
// in the browser via WebGPU. Unlike OpenAI / Anthropic / Ollama (which the
// WASM crate calls via fetch), Web-LLM is a JS library — we orchestrate it
// here and merge its findings with the WASM rule scanner inside DlpPanel.
//
// The system prompt is intentionally identical to the one in
// crates/dlp-agent/src/llm.rs so the two LLM providers behave the same way.
// If you change one, change both.

import type { Finding, LlmConfig, Severity } from "./types";
import { chunkText } from "./wasm";

interface InitProgressReport {
  text: string;
  progress: number;
}

export type WebLlmProgress = (report: InitProgressReport) => void;

interface MlcEngine {
  chat: {
    completions: {
      create: (opts: {
        messages: { role: string; content: string }[];
        temperature?: number;
        max_tokens?: number;
        response_format?: { type: "json_object" };
      }) => Promise<{
        choices: { message: { content: string } }[];
      }>;
    };
  };
  unload?: () => Promise<void>;
}

let engineCache: { modelId: string; promise: Promise<MlcEngine> } | null = null;

/** Drop and unload the cached engine. Used when a scan errors mid-flight —
 * web-llm's WASM state can be left inconsistent (e.g. after a grammar
 * compiler crash), so a clean rebuild beats limping along. */
function invalidateEngine() {
  if (!engineCache) return;
  const old = engineCache;
  engineCache = null;
  void old.promise.then((e) => e.unload?.()).catch(() => {});
}

export function isWebGpuAvailable(): boolean {
  if (typeof navigator === "undefined") return false;
  return Boolean((navigator as unknown as { gpu?: unknown }).gpu);
}

/**
 * Lazily create and cache an MLC engine for `modelId`. If the user switches
 * models we tear down the previous engine — keeping two large models loaded
 * simultaneously is expensive (300-700 MB each).
 */
export async function getEngine(
  modelId: string,
  onProgress?: WebLlmProgress,
): Promise<MlcEngine> {
  if (!isWebGpuAvailable()) {
    throw new Error(
      "WebGPU is unavailable in this browser. Use a recent Chrome / Edge / Safari Tech Preview build.",
    );
  }
  if (engineCache && engineCache.modelId === modelId) {
    return engineCache.promise;
  }
  invalidateEngine();
  const promise = (async (): Promise<MlcEngine> => {
    const mod = await import("@mlc-ai/web-llm");
    const engine = await mod.CreateMLCEngine(modelId, {
      initProgressCallback: onProgress,
    });
    return engine as unknown as MlcEngine;
  })();
  engineCache = { modelId, promise };
  return promise;
}

// Fallback prompt used when the caller doesn't inject one via
// LlmConfig.system_prompt. Real prompts are typically built by
// `buildSystemPrompt()` in web/lib/prompt.ts and passed through.
const DEFAULT_SYSTEM_PROMPT = `You are a data loss prevention (DLP) classifier.
Given a text snippet, identify any sensitive entities that are NOT typically caught by simple regex rules: names, addresses, medical info, financial details described in prose, secrets embedded in narrative text, internal project codenames, etc.
Respond with strict JSON only — no prose, no code fences:
{"findings":[{"label":"<entity type>","text":"<the exact substring from the input>","severity":"low|medium|high|critical","rule_id":"<short_snake_case_id>"}]}
If nothing is found, return {"findings":[]}.
Rules:
- "text" MUST be an exact substring of the input. Do not paraphrase.
- Do not flag entities that are obviously fictitious examples (e.g. john@example.com).
- Prefer fewer high-precision findings over many low-precision ones.`;

interface RawFinding {
  label?: string;
  text?: string;
  severity?: string;
  rule_id?: string;
}

export interface WebLlmScanOptions {
  /** Model load / download progress (initProgressCallback under the hood). */
  onModelProgress?: WebLlmProgress;
  /** Per-chunk progress: emitted before each chunk's LLM call. */
  onChunkProgress?: (current: number, total: number) => void;
  /** Called once per chunk with the model's raw text response and the
   * post-parse finding count. Useful for diagnosing why tiny models return
   * 0 findings (parse failure vs the model genuinely saying "none"). */
  onChunkResponse?: (info: {
    chunkIndex: number;
    raw: string;
    parsedCount: number;
  }) => void;
  /** When set, the input is split into overlapping chunks. Default 2500 —
   * fits in a 4K-context model with system prompt + JSON output room. */
  chunkChars?: number;
  /** Min overlap between adjacent chunks. Default 200. */
  chunkOverlap?: number;
}

export async function webllmScan(
  text: string,
  config: LlmConfig,
  options: WebLlmScanOptions = {},
): Promise<Finding[]> {
  const engine = await getEngine(config.model, options.onModelProgress);
  const chunkChars = options.chunkChars ?? 2500;
  const chunkOverlap = options.chunkOverlap ?? 200;
  const systemPrompt = config.system_prompt || DEFAULT_SYSTEM_PROMPT;

  // Use the WASM chunker so chunk boundaries + offset accounting match the
  // hosted-provider path in agent::scan.
  const chunks =
    chunkChars > 0 && text.length > chunkChars
      ? await chunkText(text, chunkChars, chunkOverlap)
      : [{ start: 0, text }];

  const all: Finding[] = [];
  try {
    for (let i = 0; i < chunks.length; i++) {
      options.onChunkProgress?.(i + 1, chunks.length);
      const chunk = chunks[i];
      // NB: we intentionally do NOT pass `response_format: { type: "json_object" }`.
      // In @mlc-ai/web-llm 0.2.x, that path goes through XGrammar's
      // `GrammarCompiler.CompileJSONSchema`, which expects a `schema` *string*
      // and crashes with `BindingError: Cannot pass non-string to std::string`
      // when only `type` is set. Tiny instruct models (Qwen2 0.5B / 1.5B) follow
      // the prompt's JSON instruction reliably enough at temperature=0; our
      // `parseFindings` strips code fences and tolerates malformed output.
      const completion = await engine.chat.completions.create({
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: chunk.text },
        ],
        temperature: 0,
        max_tokens: 1024,
      });
      const content = completion.choices[0]?.message?.content ?? "";
      const raw = parseFindings(content);
      options.onChunkResponse?.({
        chunkIndex: i,
        raw: content,
        parsedCount: raw.length,
      });
      const local = anchorFindings(chunk.text, raw);
      for (const f of local) {
        all.push({
          ...f,
          start: chunk.start + f.start,
          end: chunk.start + f.end,
        });
      }
    }
  } catch (err) {
    // After a grammar / runtime failure inside web-llm, the engine's WASM
    // state may be inconsistent. Drop it so the next scan rebuilds.
    invalidateEngine();
    throw err;
  }
  return all;
}

// Tiny instruct models (especially Qwen2 0.5B) often wrap their JSON in prose
// ("Here is the result: { ... } as you can see..."). We try strict JSON
// first; on failure we fall back to a balanced-bracket scan that picks the
// first top-level `{...}` block. Any further failure returns `[]` rather
// than throwing — the caller treats parse misses as "no findings."
function parseFindings(content: string): RawFinding[] {
  const trimmed = stripCodeFences(content.trim());

  const tryParse = (s: string): RawFinding[] | null => {
    try {
      const v = JSON.parse(s) as { findings?: unknown };
      return Array.isArray(v.findings) ? (v.findings as RawFinding[]) : null;
    } catch {
      return null;
    }
  };

  const direct = tryParse(trimmed);
  if (direct) return direct;

  const block = extractFirstJsonObject(trimmed);
  if (block) {
    const lenient = tryParse(block);
    if (lenient) return lenient;
  }

  return [];
}

function stripCodeFences(s: string): string {
  let r = s;
  if (r.startsWith("```json")) r = r.slice(7);
  else if (r.startsWith("```")) r = r.slice(3);
  if (r.endsWith("```")) r = r.slice(0, -3);
  return r.trim();
}

/** Find the first top-level `{...}` block in `s`, respecting string literals
 * and escape sequences. Used to recover JSON from prose-wrapped output. */
function extractFirstJsonObject(s: string): string | null {
  const start = s.indexOf("{");
  if (start < 0) return null;
  let depth = 0;
  let inStr = false;
  let escape = false;
  for (let i = start; i < s.length; i++) {
    const c = s[i];
    if (escape) {
      escape = false;
      continue;
    }
    if (c === "\\") {
      escape = true;
      continue;
    }
    if (c === '"') {
      inStr = !inStr;
      continue;
    }
    if (inStr) continue;
    if (c === "{") depth++;
    else if (c === "}") {
      depth--;
      if (depth === 0) return s.slice(start, i + 1);
    }
  }
  return null;
}

// Mirrors anchor_findings in crates/dlp-agent/src/llm.rs — never trust the
// model's offsets; re-anchor by substring search. Skip findings whose claimed
// "text" doesn't appear verbatim in the source.
function anchorFindings(haystack: string, raw: RawFinding[]): Finding[] {
  const out: Finding[] = [];
  for (const r of raw) {
    if (!r.text) continue;
    const start = haystack.indexOf(r.text);
    if (start < 0) continue;
    out.push({
      rule_id: r.rule_id || sanitizeRuleId(r.label ?? ""),
      label: r.label || "LLM-detected sensitive entity",
      severity: parseSeverity(r.severity),
      start,
      end: start + r.text.length,
      matched: r.text,
      source: "llm",
    });
  }
  return out;
}

function parseSeverity(s?: string): Severity {
  switch (s?.toLowerCase()) {
    case "critical":
      return "critical";
    case "high":
      return "high";
    case "medium":
      return "medium";
    default:
      return "low";
  }
}

function sanitizeRuleId(label: string): string {
  const cleaned = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return cleaned ? `llm_${cleaned}` : "llm_finding";
}

const SEVERITY_RANK: Record<Severity, number> = {
  low: 1,
  medium: 2,
  high: 3,
  critical: 4,
};

/**
 * Mirror of dedupe_overlaps in crates/dlp-agent/src/detector.rs.
 *
 *  Pass 1: drop **exact duplicates** (same start/end/rule_id) — these come
 *  from chunked LLM scans where the same entity sits in the overlap of two
 *  adjacent chunks.
 *  Pass 2: drop **strict subsets** with severity-aware direction.
 */
export function dedupeFindings(findings: Finding[]): Finding[] {
  // Pass 1
  const seen = new Set<string>();
  const unique = findings.filter((f) => {
    const k = `${f.rule_id}|${f.start}|${f.end}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });

  // Pass 2 — strict subsets + exact-span dedupe (mirrors detector.rs).
  const n = unique.length;
  const keep = new Array<boolean>(n).fill(true);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      if (i === j || !keep[i] || !keep[j]) continue;
      const a = unique[i];
      const b = unique[j];
      const sameSpan = a.start === b.start && a.end === b.end;
      if (sameSpan && i < j) {
        const ra = SEVERITY_RANK[a.severity];
        const rb = SEVERITY_RANK[b.severity];
        if (ra > rb) keep[j] = false;
        else if (ra < rb) keep[i] = false;
        else keep[j] = false;
        continue;
      }
      const aContainsB = a.start <= b.start && a.end >= b.end && !sameSpan;
      if (!aContainsB) continue;
      if (SEVERITY_RANK[a.severity] < SEVERITY_RANK[b.severity]) {
        keep[i] = false;
      } else {
        keep[j] = false;
      }
    }
  }
  return unique.filter((_, i) => keep[i]);
}

/** Curated list of MLC prebuilt small-instruct models suitable for DLP. */
export const WEBLLM_MODELS: { id: string; label: string; sizeMb: number }[] = [
  { id: "Qwen2-0.5B-Instruct-q4f16_1-MLC", label: "Qwen2 0.5B Instruct", sizeMb: 350 },
  { id: "Qwen2-1.5B-Instruct-q4f16_1-MLC", label: "Qwen2 1.5B Instruct", sizeMb: 950 },
  { id: "Qwen2.5-0.5B-Instruct-q4f16_1-MLC", label: "Qwen2.5 0.5B Instruct", sizeMb: 350 },
  { id: "Qwen2.5-1.5B-Instruct-q4f16_1-MLC", label: "Qwen2.5 1.5B Instruct", sizeMb: 950 },
  { id: "Llama-3.2-1B-Instruct-q4f16_1-MLC", label: "Llama 3.2 1B Instruct", sizeMb: 700 },
  { id: "Llama-3.2-3B-Instruct-q4f16_1-MLC", label: "Llama 3.2 3B Instruct", sizeMb: 1900 },
  { id: "gemma-2-2b-it-q4f16_1-MLC", label: "Gemma 2 2B Instruct", sizeMb: 1500 },
];
