// Quick rule-only smoke test of the WASM module from Node.
// We use the synchronous `scanRules` path so the test doesn't depend on the
// browser `fetch`/CORS behavior the LLM path needs.

import init, { scanRules, listRules } from "../web/wasm/dlp_agent.js";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const wasmBytes = await readFile(resolve(here, "../web/wasm/dlp_agent_bg.wasm"));
await init({ module_or_path: wasmBytes });

const sample = `Hi team — please archive the following customer record:
Patient: Maria Gonzalez
Email: maria.gonzalez+billing@acme-corp.com
DOB: 04/12/1981
SSN: 412-58-9931
Card on file: 4111 1111 1111 1111
Address: 1500 Pine Avenue, Springfield
IP 203.0.113.42
Slack token: xoxb-1234567890-abcdefghijk
Stripe key: sk_test_FAKEFAKEFAKEFAKEFAKEFAKEFAKE
sk-proj-abcd1234EFGHijklMNOPqrstUVWX
ETH wallet: 0x52908400098527886E0F7030069857D2E4169EE7
Dr. James Park left a voicemail; please call back.
She works on Wall Street.
`;

const rules = listRules({});
console.log(`built-in rules: ${rules.length}`);

const findings = scanRules(sample, {});
console.log(`findings: ${findings.length}`);
for (const f of findings) {
  console.log(`  [${f.severity}] ${f.rule_id} → ${JSON.stringify(f.matched)}`);
}

const expected = [
  "email",
  "ssn_us",
  "credit_card",
  "ipv4",
  "openai_key",
  "person_name_label",
  "person_name_honorific",
  "dob",
  "slack_token",
  "stripe_key",
  "ethereum_address",
  "street_address_us",
];

// "Wall Street" must NOT trigger person_name (gazetteer should reject).
const hasWallStreetFalsePositive = findings.some(
  (f) => f.rule_id === "person_name" && f.matched.includes("Wall Street"),
);
if (hasWallStreetFalsePositive) {
  console.error("FALSE POSITIVE: 'Wall Street' triggered person_name");
  process.exit(1);
}
const ids = new Set(findings.map((f) => f.rule_id));
const missing = expected.filter((e) => !ids.has(e));
if (missing.length) {
  console.error(`MISSING: ${missing.join(", ")}`);
  process.exit(1);
}
console.log("OK");
