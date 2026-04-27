// Smoke test the WASM chunker + verify rule findings still work end-to-end on
// a long synthetic document. Mirrors what the webllm orchestrator does, minus
// the actual LLM call (which would require WebGPU + a model download).

import init, { chunkText, scanRules } from "../web/wasm/dlp_agent.js";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const wasmBytes = await readFile(resolve(here, "../web/wasm/dlp_agent_bg.wasm"));
await init({ module_or_path: wasmBytes });

// Synthesize ~10 KB of text with PII scattered through it.
const filler = "Lorem ipsum dolor sit amet, consectetur adipiscing elit. ".repeat(20);
const blocks = [];
for (let i = 0; i < 10; i++) {
  blocks.push(`Block ${i}: ${filler}`);
  if (i === 2) blocks.push("Patient: Maria Gonzalez, DOB: 04/12/1981.");
  if (i === 5) blocks.push("Card on file: 4111 1111 1111 1111 (sk-proj-abcd1234EFGHijklMNOPqrstUVWX).");
  if (i === 8) blocks.push("Dr. James Park, SSN 412-58-9931.");
}
const text = blocks.join("\n\n");

console.log(`text length: ${text.length} chars`);

const chunks = chunkText(text, 1500, 200);
console.log(`chunks: ${chunks.length}`);

// Coverage check: every byte of `text` must appear in at least one chunk.
let covered = new Array(text.length).fill(false);
for (const c of chunks) {
  for (let i = c.start; i < c.start + c.text.length; i++) covered[i] = true;
  // Verify the chunk's substring is exactly text[start..start+len]
  const slice = text.slice(c.start, c.start + c.text.length);
  if (slice !== c.text) {
    console.error(`chunk @ ${c.start}: text mismatch`);
    process.exit(1);
  }
}
const uncovered = covered.filter((x) => !x).length;
if (uncovered > 0) {
  console.error(`coverage gap: ${uncovered} bytes uncovered`);
  process.exit(1);
}

// Verify each PII span is wholly inside at least one chunk (otherwise the LLM
// in real use would see only a fragment and fail to anchor the finding).
const ssn = "412-58-9931";
const card = "4111 1111 1111 1111";
const name = "Maria Gonzalez";
for (const target of [ssn, card, name]) {
  const wholly = chunks.some((c) => c.text.includes(target));
  if (!wholly) {
    console.error(`PII straddled all chunks: ${target}`);
    process.exit(1);
  }
}

// Sanity: rules still find everything in the full text.
const findings = scanRules(text, {});
const ids = new Set(findings.map((f) => f.rule_id));
const expected = ["ssn_us", "credit_card", "openai_key", "person_name_label", "person_name_honorific", "dob"];
const missing = expected.filter((e) => !ids.has(e));
if (missing.length) {
  console.error(`MISSING rules: ${missing.join(", ")}`);
  process.exit(1);
}
console.log(`rule findings: ${findings.length}, all expected ids present`);
console.log("OK");
