"use client";

import type { Chunk, Finding, RuleSpec, ScanOptions, ScanReport } from "./types";

// The wasm-pack `--target web` output is a plain ESM module: importing it gives
// us the bindings, and calling its default export kicks off WASM instantiation.
// The `.wasm` file is referenced via `new URL('./dlp_agent_bg.wasm', import.meta.url)`
// inside the generated JS, which Next.js/Turbopack emits as a static asset
// automatically — no webpack experiments needed.

interface DlpModule {
  scan: (text: string, options: ScanOptions) => Promise<ScanReport>;
  scanRules: (text: string, options: ScanOptions) => Finding[];
  redact: (text: string, findings: Finding[], options: ScanOptions) => string;
  listRules: (options: ScanOptions) => RuleSpec[];
  chunkText: (text: string, chunkChars: number, overlapChars: number) => Chunk[];
}

let modulePromise: Promise<DlpModule> | null = null;

async function loadModule(): Promise<DlpModule> {
  const mod = await import("../wasm/dlp_agent.js");
  await mod.default();
  return mod as unknown as DlpModule;
}

export function ensureWasm(): Promise<DlpModule> {
  if (!modulePromise) modulePromise = loadModule();
  return modulePromise;
}

export async function scan(
  text: string,
  options: ScanOptions = {},
): Promise<ScanReport> {
  const m = await ensureWasm();
  return m.scan(text, options);
}

export async function scanRules(
  text: string,
  options: ScanOptions = {},
): Promise<Finding[]> {
  const m = await ensureWasm();
  return m.scanRules(text, options);
}

export async function redact(
  text: string,
  findings: Finding[],
  options: ScanOptions = {},
): Promise<string> {
  const m = await ensureWasm();
  return m.redact(text, findings, options);
}

export async function listRules(
  options: ScanOptions = {},
): Promise<RuleSpec[]> {
  const m = await ensureWasm();
  return m.listRules(options);
}

export async function chunkText(
  text: string,
  chunkChars: number,
  overlapChars = 200,
): Promise<Chunk[]> {
  const m = await ensureWasm();
  return m.chunkText(text, chunkChars, overlapChars);
}
