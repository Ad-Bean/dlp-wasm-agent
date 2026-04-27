"use client";

// Pipeline runner. Each "stage" wraps a single agent — sets its status to
// running, times it, captures a result summary, and emits a fresh snapshot
// of `PipelineState` so the UI can re-render. Failures bubble up; the agent
// that errored is marked "error" with the message; downstream stages stay
// "pending" (the runner stops at the first error).

import type { Finding, ScanReport } from "@/lib/types";
import { redact, scan, scanRules } from "@/lib/wasm";
import { dedupeFindings, webllmScan } from "@/lib/webllm";
import { extractPdfText } from "@/lib/pdf";
import { isSparseText, ocrPdfFile } from "@/lib/ocr";
import {
  AGENT_IDS,
  type AgentRun,
  type AgentState,
  type PipelineConfig,
  type PipelineOutput,
  type PipelineSource,
  type PipelineState,
} from "./types";

function initialState(): PipelineState {
  return {
    agents: [
      { id: AGENT_IDS.source, label: "Source ingestion", state: "pending" },
      { id: AGENT_IDS.ocr, label: "OCR (Tesseract.js)", state: "pending" },
      { id: AGENT_IDS.regex, label: "Regex detector", state: "pending" },
      { id: AGENT_IDS.llm, label: "PII classifier (LLM)", state: "pending" },
      { id: AGENT_IDS.dedupe, label: "Merge & dedupe", state: "pending" },
      { id: AGENT_IDS.redact, label: "Redactor", state: "pending" },
    ],
  };
}

export async function runPipeline(
  source: PipelineSource,
  config: PipelineConfig,
  onState: (s: PipelineState) => void,
): Promise<PipelineOutput> {
  const state = initialState();

  const findAgent = (id: string): AgentRun => {
    const a = state.agents.find((x) => x.id === id);
    if (!a) throw new Error(`unknown agent id: ${id}`);
    return a;
  };
  const emit = () => onState({ agents: state.agents.map((a) => ({ ...a })) });

  function setState(id: string, patch: Partial<AgentRun>) {
    Object.assign(findAgent(id), patch);
    emit();
  }

  async function step<T>(
    id: string,
    fn: () => Promise<T> | T,
    summarize?: (r: T) => string,
  ): Promise<T> {
    setState(id, { state: "running", progress: undefined, message: undefined });
    const start = performance.now();
    try {
      const r = await fn();
      setState(id, {
        state: "done",
        durationMs: performance.now() - start,
        summary: summarize?.(r),
      });
      return r;
    } catch (e) {
      setState(id, {
        state: "error",
        durationMs: performance.now() - start,
        error: e instanceof Error ? e.message : String(e),
      });
      throw e;
    }
  }

  function skip(id: string, message?: string) {
    setState(id, { state: "skipped" as AgentState, message });
  }

  // ── Stage 1: Source ingestion ────────────────────────────────────────────
  let text: string;
  if (source.kind === "text") {
    text = await step(
      AGENT_IDS.source,
      () => source.text,
      (t) => `${t.length.toLocaleString()} chars (text input)`,
    );
  } else {
    text = await step(
      AGENT_IDS.source,
      async () => source.preExtracted ?? (await extractPdfText(source.file)),
      (t) => `${t.length.toLocaleString()} chars (PDF text layer)`,
    );
  }

  // ── Stage 2: OCR (only meaningful for PDFs, only when needed) ───────────
  if (source.kind === "pdf") {
    const wantOcr =
      config.ocrMode === "always" ||
      (config.ocrMode === "auto" && isSparseText(text));
    if (config.ocrMode === "never") {
      skip(AGENT_IDS.ocr, "disabled by user");
    } else if (!wantOcr) {
      skip(AGENT_IDS.ocr, "PDF has a usable text layer");
    } else {
      const ocrText = await step(
        AGENT_IDS.ocr,
        () =>
          ocrPdfFile(source.file, {
            onPageProgress: (current, total) =>
              setState(AGENT_IDS.ocr, {
                state: "running",
                message: `page ${current} / ${total}`,
                progress: current / total,
              }),
            onWorkerProgress: (info) =>
              setState(AGENT_IDS.ocr, {
                state: "running",
                message: `${info.status} (${Math.round(info.progress * 100)}%)`,
              }),
          }),
        (t) => `${t.length.toLocaleString()} chars from OCR`,
      );
      // OCR output replaces the PDF text layer when it produced more content.
      // For purely-scanned PDFs the text layer is near-empty; for hybrid PDFs
      // we'd need a smarter merge — for now, take whichever has more chars.
      if (ocrText.length > text.length) text = ocrText;
    }
  } else {
    skip(AGENT_IDS.ocr, "input is plain text");
  }

  // ── Stage 3: Regex detector (always runs) ────────────────────────────────
  const ruleFindings = await step(
    AGENT_IDS.regex,
    () =>
      scanRules(text, {
        ...(config.extraRules && config.extraRules.length > 0
          ? { extra_rules: config.extraRules }
          : {}),
      }),
    (f) =>
      `${f.length} findings${
        config.extraRules?.length
          ? ` (incl. ${config.extraRules.length} custom rule${config.extraRules.length === 1 ? "" : "s"})`
          : ""
      }`,
  );

  // ── Stage 4: PII classifier (LLM) ────────────────────────────────────────
  let llmFindings: Finding[] = [];
  if (!config.llmEnabled || !config.llmConfig) {
    skip(AGENT_IDS.llm, "LLM augmentation disabled");
  } else if (config.llmConfig.provider === "webllm") {
    llmFindings = await step(
      AGENT_IDS.llm,
      () =>
        webllmScan(text, config.llmConfig!, {
          onModelProgress: (p) => {
            config.llmHooks?.onModelProgress?.(p);
            setState(AGENT_IDS.llm, {
              state: "running",
              message: p.text,
              progress: p.progress,
            });
          },
          onChunkProgress: (current, total) => {
            config.llmHooks?.onChunkProgress?.(current, total);
            setState(AGENT_IDS.llm, {
              state: "running",
              message: `chunk ${current} / ${total}`,
              progress: current / total,
            });
          },
        }),
      (f) => `${f.length} findings`,
    );
  } else {
    // Hosted / local providers route through the WASM scan path. We extract
    // only the LLM-source findings here so the merge stage's dedup math
    // matches the webllm path.
    const report: ScanReport = await step(
      AGENT_IDS.llm,
      () =>
        scan(text, {
          llm: config.llmConfig,
          // Match the chunk defaults DlpPanel used to set inline.
          ...(text.length > 4000
            ? { chunk_chars: 3500, chunk_overlap: 200 }
            : {}),
        }),
      (r) =>
        `${r.findings.filter((f) => f.source === "llm").length} findings`,
    );
    llmFindings = report.findings.filter((f) => f.source === "llm");
  }

  // ── Stage 5: Merge + dedupe ──────────────────────────────────────────────
  const merged = await step(
    AGENT_IDS.dedupe,
    () =>
      dedupeFindings(
        [...ruleFindings, ...llmFindings].sort((a, b) => a.start - b.start),
      ),
    (f) => `${f.length} findings (kept after dedupe)`,
  );

  // ── Stage 6: Redactor ────────────────────────────────────────────────────
  const redacted = await step(
    AGENT_IDS.redact,
    () => redact(text, merged, {}),
    (r) => `${r.length.toLocaleString()} chars output`,
  );

  return { text, findings: merged, redacted };
}
