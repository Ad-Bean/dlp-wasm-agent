import type { Finding, LlmConfig, RuleSpec } from "@/lib/types";

export type AgentState =
  | "pending"
  | "running"
  | "done"
  | "skipped"
  | "error";

export interface AgentRun {
  id: string;
  label: string;
  state: AgentState;
  /** Total wall-clock duration in ms. Set when state moves to done/error. */
  durationMs?: number;
  /** Optional sub-progress while running (0..1). */
  progress?: number;
  /** Optional one-line status message ("page 3/12", "downloading model"). */
  message?: string;
  /** Short summary of the agent's output ("13 findings", "8.4 KB extracted"). */
  summary?: string;
  /** Set when state === "error". */
  error?: string;
}

/** Snapshot of the entire pipeline at a single point in time. The runner
 * passes a fresh snapshot to `onState` each time anything changes. */
export interface PipelineState {
  agents: AgentRun[];
}

export type PipelineSource =
  | { kind: "text"; text: string }
  | { kind: "pdf"; file: File; preExtracted?: string };

export interface PipelineConfig {
  /** Auto = OCR fallback only when pdfjs returns near-empty text.
   *  Always = OCR even when pdfjs has text. Never = skip the agent entirely. */
  ocrMode: "auto" | "always" | "never";
  llmEnabled: boolean;
  llmConfig?: LlmConfig;
  /** Hook for the LLM agent's status callbacks (model load + chunks). */
  llmHooks?: {
    onModelProgress?: (info: { progress: number; text: string }) => void;
    onChunkProgress?: (current: number, total: number) => void;
  };
  /** User-defined rules added to the regex detector on top of built-ins. */
  extraRules?: RuleSpec[];
}

export interface PipelineOutput {
  text: string;
  findings: Finding[];
  redacted: string;
}

/** Stable agent ids used throughout the runner + UI. */
export const AGENT_IDS = {
  source: "source",
  ocr: "ocr",
  regex: "regex",
  llm: "llm",
  dedupe: "dedupe",
  redact: "redact",
} as const;
