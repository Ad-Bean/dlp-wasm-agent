// TypeScript shapes that mirror the serde representations exposed by the WASM crate.
// Keep these in sync with crates/dlp-agent/src/{rules,detector,llm,agent}.rs.

export type Severity = "low" | "medium" | "high" | "critical";

export type FindingSource = "rule" | "llm";

export interface Finding {
  rule_id: string;
  label: string;
  severity: Severity;
  start: number;
  end: number;
  matched: string;
  source: FindingSource;
}

export interface ScanReport {
  findings: Finding[];
  redacted: string;
}

export interface RuleSpec {
  id: string;
  label: string;
  pattern: string;
  severity: Severity;
  validator?: "none" | "luhn" | "ssn" | "person_name" | null;
  redact_with?: string | null;
}

export type LlmProvider =
  | "openai"
  | "anthropic"
  | "ollama"
  | "openai_compatible"
  // Runs in-browser via WebGPU through @mlc-ai/web-llm. Never passed through
  // to the WASM `scan()` call — DlpPanel branches and orchestrates this on
  // the JS side. Listed in the union so it can flow through the same UI state.
  | "webllm";

export interface LlmConfig {
  provider: LlmProvider;
  model: string;
  api_key?: string;
  base_url?: string;
  temperature?: number;
  max_tokens?: number;
  /** Override the default DLP system prompt entirely. The provider settings
   * UI builds this from category toggles + custom instructions and injects
   * it at scan time; both the WASM-side providers and web-llm honor it. */
  system_prompt?: string;
}

export interface ScanOptions {
  rules?: RuleSpec[];
  extra_rules?: RuleSpec[];
  llm?: LlmConfig;
  redact?: boolean;
  /** When set, splits the LLM input into overlapping chunks of this many chars
   * before sending. Required for small-context-window models (~4-8K tokens) on
   * multi-page documents. Omit / 0 → single LLM call over the whole input. */
  chunk_chars?: number;
  /** Minimum char overlap between adjacent chunks (default 200). */
  chunk_overlap?: number;
}

export interface Chunk {
  start: number;
  text: string;
}
