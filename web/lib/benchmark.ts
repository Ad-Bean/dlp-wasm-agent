"use client";

// Tiny benchmark harness for comparing the regex engine to the LLM provider
// (currently only Web-LLM, since the hosted/local providers can't easily be
// timed without real API keys). Times are wall-clock from `performance.now`.

import type { Finding, LlmConfig } from "./types";
import { scanRules } from "./wasm";
import { webllmScan, type WebLlmScanOptions } from "./webllm";

export interface BenchResult {
  method: string;
  runs: number;
  meanMs: number;
  medianMs: number;
  minMs: number;
  maxMs: number;
  /** Findings from the *last* run (used for comparison reports). */
  findings: Finding[];
  /** Throughput: source bytes processed per second of wall-clock time. */
  bytesPerSec: number;
  /** Per-chunk raw model responses (LLM benchmarks only). Populated by
   * `benchmarkWebllm` — the BenchmarkPanel reads this to explain a 0-findings
   * outcome. Undefined for regex benchmarks. */
  rawSamples?: { chunkIndex: number; raw: string; parsedCount: number }[];
}

async function timeRuns<T>(
  fn: () => Promise<T> | T,
  runs: number,
): Promise<{ ms: number[]; result: T }> {
  let result: T | undefined;
  const ms: number[] = [];
  for (let i = 0; i < runs; i++) {
    const start = performance.now();
    result = await fn();
    ms.push(performance.now() - start);
  }
  return { ms, result: result as T };
}

function summarize(
  method: string,
  runs: number,
  ms: number[],
  textLen: number,
  findings: Finding[],
): BenchResult {
  const sorted = [...ms].sort((a, b) => a - b);
  const mean = ms.reduce((a, b) => a + b, 0) / Math.max(1, ms.length);
  const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
  return {
    method,
    runs,
    meanMs: mean,
    medianMs: median,
    minMs: sorted[0] ?? 0,
    maxMs: sorted[sorted.length - 1] ?? 0,
    findings,
    bytesPerSec: mean > 0 ? textLen / (mean / 1000) : 0,
  };
}

/** Run the regex scanner `runs` times and report timing stats. The first call
 * pays a one-time WASM cold-start cost — we accept that, since for tiny
 * inputs it dominates and reporting an unwarmed-vs-warmed split would be
 * misleading. */
export async function benchmarkRegex(
  text: string,
  runs = 5,
): Promise<BenchResult> {
  const { ms, result } = await timeRuns(() => scanRules(text, {}), runs);
  return summarize(`Regex (${runs} runs)`, runs, ms, text.length, result);
}

/** Run web-llm once. Multiple runs would amortize, but the first call already
 * benefits from the engine cache (set up by ensureWebllmReady). The returned
 * timing is for a single end-to-end scan including chunking + JSON parsing. */
export async function benchmarkWebllm(
  text: string,
  config: LlmConfig,
  options: WebLlmScanOptions = {},
): Promise<BenchResult> {
  // Diagnostic: capture each chunk's raw model output so the UI can show
  // *why* findings count is 0 (parse failure vs model said "none").
  const samples: { chunkIndex: number; raw: string; parsedCount: number }[] = [];
  const wrapped: WebLlmScanOptions = {
    ...options,
    onChunkResponse: (info) => {
      samples.push(info);
      options.onChunkResponse?.(info);
    },
  };
  const start = performance.now();
  const findings = await webllmScan(text, config, wrapped);
  const dur = performance.now() - start;
  const result = summarize(
    `Web-LLM (${config.model})`,
    1,
    [dur],
    text.length,
    findings,
  );
  result.rawSamples = samples;
  return result;
}

export interface OverlapStats {
  /** Findings the regex engine reported that no LLM finding overlaps with. */
  regexOnly: Finding[];
  /** Findings the LLM reported that no regex finding overlaps with. */
  llmOnly: Finding[];
  /** Findings reported by both — paired by best span overlap. */
  shared: { regex: Finding; llm: Finding }[];
}

/** Greedy overlap match: a regex finding and an LLM finding are "the same"
 * if their spans overlap by at least 50% of the shorter one. Used to show
 * which provider catches what the other misses. */
export function computeOverlap(
  regex: Finding[],
  llm: Finding[],
): OverlapStats {
  const used = new Set<number>();
  const shared: { regex: Finding; llm: Finding }[] = [];
  const regexOnly: Finding[] = [];

  for (const r of regex) {
    let bestIdx = -1;
    let bestOverlap = 0;
    for (let i = 0; i < llm.length; i++) {
      if (used.has(i)) continue;
      const l = llm[i];
      const overlapStart = Math.max(r.start, l.start);
      const overlapEnd = Math.min(r.end, l.end);
      const overlap = Math.max(0, overlapEnd - overlapStart);
      const minLen = Math.min(r.end - r.start, l.end - l.start);
      if (minLen > 0 && overlap / minLen >= 0.5 && overlap > bestOverlap) {
        bestIdx = i;
        bestOverlap = overlap;
      }
    }
    if (bestIdx >= 0) {
      used.add(bestIdx);
      shared.push({ regex: r, llm: llm[bestIdx] });
    } else {
      regexOnly.push(r);
    }
  }

  const llmOnly = llm.filter((_, i) => !used.has(i));
  return { regexOnly, llmOnly, shared };
}

export function formatMs(ms: number): string {
  if (ms < 10) return `${ms.toFixed(2)} ms`;
  if (ms < 1000) return `${ms.toFixed(0)} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

export function formatThroughput(bytesPerSec: number): string {
  if (bytesPerSec > 1_000_000)
    return `${(bytesPerSec / 1_000_000).toFixed(1)} MB/s`;
  if (bytesPerSec > 1000) return `${(bytesPerSec / 1000).toFixed(1)} KB/s`;
  return `${bytesPerSec.toFixed(0)} B/s`;
}
