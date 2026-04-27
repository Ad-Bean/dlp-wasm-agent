# DLP WASM Agent

```
    ____    _      ____           __        __    _    ____    __  __
   |  _ \  | |    |  _ \          \ \      / /   / \  / ___|  |  \/  |
   | | | | | |    | |_) |  _____   \ \ /\ / /   / _ \ \___ \  | |\/| |
   | |_| | | |___ |  __/  |_____|   \ V  V /   / ___ \ ___) | | |  | |
   |____/  |_____||_|                \_/\_/   /_/   \_\____/  |_|  |_|

    ╶─ browser-native data loss prevention ─╴
       Rust → WASM regex  +  optional in-browser LLM (WebGPU)
```

A multi-agent DLP pipeline that runs entirely in the browser. **47 built-in
regex rules** + an optional **LLM stage** (in-browser Qwen via WebGPU, or
any of OpenAI / Anthropic / Ollama / OpenAI-compatible) for prose-embedded
entities. Tesseract.js OCR fallback for scanned PDFs. No server.

## Pipeline

```
   ┌─────────┐   ┌─────────┐   ┌──────────┐
   │ Source  │──►│   OCR   │──►│  Regex   │───┐
   │ ingest  │   │ (option)│   │ detector │   │
   └─────────┘   └─────────┘   └──────────┘   │
   text / pdfjs   Tesseract     47 rules +    │
                                custom rules  ▼
   ┌──────────┐  ┌──────────┐  ┌────────────┐
   │ Redactor │◄─│  Merge & │◄─│    PII     │
   │          │  │  dedupe  │  │ classifier │
   └──────────┘  └──────────┘  └────────────┘
   WASM engine   cross-source   5 LLM
                 dedupe         providers
```

Each agent's status / timing / output summary streams into a live `Pipeline`
panel in the sidebar. Default pipeline runs `source → ocr (skip if not
needed) → regex → llm (skip if not enabled) → dedupe → redact`.

## Architecture

```
   ┌── browser ───────────────────────────────────────────┐
   │                                                      │
   │  TypeScript                                          │
   │   • DlpPanel  ─ orchestrator + UI                    │
   │   • pipeline/runner.ts  ─ stage coordinator          │
   │   • pdf.ts · ocr.ts · webllm.ts · benchmark.ts       │
   │                │                                     │
   │                ▼ wasm-bindgen                        │
   │  ┌──────── WebAssembly ─────────┐                    │
   │  │  dlp-agent (Rust)            │                    │
   │  │  • rules.rs  ─ 47 built-ins  │                    │
   │  │  • detector.rs  ─ engine +   │                    │
   │  │      same-span / subset      │                    │
   │  │      dedupe                  │                    │
   │  │  • chunking.rs  ─ UTF-8 +    │                    │
   │  │      soft-break splits       │                    │
   │  │  • llm.rs  ─ fetch() to      │                    │
   │  │      hosted providers        │                    │
   │  └──────────────┬───────────────┘                    │
   │                 │                                    │
   └─────────────────┼────────────────────────────────────┘
                     │  (only when a hosted/local LLM is picked)
                     ▼
       OpenAI · Anthropic · Ollama · OpenAI-compatible
```

Web-LLM is **JS-only** — `@mlc-ai/web-llm` runs a Qwen / Llama / Gemma model
on WebGPU and never touches the WASM module's `fetch` path. The pipeline
runner branches on `provider === "webllm"` and uses the same chunker + dedupe
either way so behavior stays consistent.

## Layout

```
crates/dlp-agent/         Rust WASM crate
  src/
    rules.rs              47 built-in regex rules + structural validators
    detector.rs           rule engine + dedupe + redaction
    chunking.rs           UTF-8 + soft-break-aligned chunker
    llm.rs                OpenAI / Anthropic / Ollama / OpenAI-compatible
    names.rs              ~600-name gazetteer for person_name validation
    agent.rs              orchestrates rules + LLM
    lib.rs                wasm-bindgen entry

web/                      Next.js 15 (App Router) + Radix Themes
  app/                    routes
  components/
    DlpPanel.tsx          top-level orchestrator
    SettingsCard.tsx      provider + custom rules (sidebar tabs)
    ProviderSettings.tsx  LLM provider config
    CustomRulesEditor.tsx user-defined regex rules
    PipelinePanel.tsx     per-agent status timeline
    BenchmarkPanel.tsx    regex-vs-LLM timing + overlap diff
    CollapsibleCard.tsx   foldable sidebar wrapper
    PdfDropzone.tsx       drag-and-drop PDF input
    HighlightedText.tsx   inline finding highlights
    FindingsList.tsx      sidebar finding cards
  lib/
    pipeline/
      runner.ts           stage coordinator
      types.ts            AgentRun + PipelineState + PipelineConfig
    wasm.ts               lazy-loaded WASM module facade
    pdf.ts                pdfjs-dist text extraction
    ocr.ts                Tesseract.js OCR agent
    webllm.ts             @mlc-ai/web-llm orchestrator + dedupe mirror
    benchmark.ts          timing helpers + overlap stats
    persisted.ts          localStorage-backed useState
    prompt.ts             configurable LLM categories + prompt builder
    types.ts              shared TS types mirroring serde shapes
  wasm/                   wasm-pack output (--target web)

scripts/
  build-wasm.sh           rebuild WASM from Rust
  smoke.mjs               Node-side smoke test of the rule scanner
  smoke-chunk.mjs         chunker correctness on synthetic 11.6 KB doc
```

## Build & run

Prereqs: `rustc` 1.95+ with `wasm32-unknown-unknown`, `wasm-pack`, Node 22+, `pnpm`.

```sh
./scripts/build-wasm.sh         # 1. compile Rust → WASM (web/wasm/)
cd web && pnpm install          # 2. install web deps
pnpm dev                        # 3. http://localhost:3000
```

After editing the Rust crate, re-run `./scripts/build-wasm.sh` and the dev
server hot-reloads on next page load.

## Tests

```sh
cargo test -p dlp-agent --lib --no-default-features  # 19 unit tests
node scripts/smoke.mjs                                # rule fixture
node scripts/smoke-chunk.mjs                          # chunker coverage
cd web && pnpm typecheck                              # tsc --noEmit
cd web && pnpm build                                  # full prod build
```

## LLM providers

Configured in `Settings → Provider` (sidebar). Provider config + categories +
custom instructions persist in `localStorage`.

| Provider            | Endpoint                                  | Key | Notes                                                                                                                                              |
| ------------------- | ----------------------------------------- | --- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `webllm`            | in-browser via WebGPU (`@mlc-ai/web-llm`) | no  | Qwen2 0.5B/1.5B · Qwen2.5 0.5B/1.5B · Llama 3.2 1B/3B · Gemma 2 2B. Fully offline after first model download (~350 MB – 2 GB cached in IndexedDB). |
| `openai`            | `api.openai.com/v1/chat/completions`      | yes | Bearer token.                                                                                                                                      |
| `anthropic`         | `api.anthropic.com/v1/messages`           | yes | `x-api-key` + browser-direct-access header.                                                                                                        |
| `ollama`            | `http://localhost:11434/api/chat`         | no  | Local llama.cpp / Ollama runtime.                                                                                                                  |
| `openai_compatible` | custom base URL + `/v1/chat/completions`  | opt | LM Studio · vLLM · llama.cpp server · etc.                                                                                                         |

The LLM is asked to find prose-embedded entities (names, addresses,
narrative secrets) regex misses. The system prompt is built from
user-toggled **categories** (8 presets) + optional **custom instructions**
(see [web/lib/prompt.ts](web/lib/prompt.ts)) and injected via
`LlmConfig.system_prompt`. Output is JSON; we re-anchor every reported
substring against the source text rather than trusting model offsets.

### Chunking for small-context models

Tiny in-browser models (Qwen2 0.5B / 1.5B) have ~4-8K-token context. The
chunker ([crates/dlp-agent/src/chunking.rs](crates/dlp-agent/src/chunking.rs))
splits input into overlapping chunks before each LLM call.

```
   text:    ┌──────────────────────────────────────────────────────────┐
            │  para 1  ¶  para 2  ¶  para 3  ¶  para 4  ¶  para 5  ¶   │
            └──────────────────────────────────────────────────────────┘

   chunks:  ┌── chunk 1 ──────────┐
                              ┌── chunk 2 ─────────────┐
                                                   ┌── chunk 3 ────...
                              └─ overlap ─┘
                                                   └─ overlap ─┘

   each cut snaps backwards to the latest paragraph / line / sentence /
   word boundary within the trailing 25% of the window.
```

- **UTF-8-safe** — never splits a codepoint.
- **Soft-break aligned** — snaps cuts to paragraph / line / sentence / word
  within the back ~25% of the window.
- **Configurable overlap** (default 200 chars) so entities straddling a cut
  appear wholly inside at least one chunk.
- `chunkText` is exposed from WASM and reused by the JS Web-LLM
  orchestrator — chunk boundaries + offset accounting match across all
  providers.

Defaults: 2500 chars / 200 overlap for Web-LLM; hosted providers run
unchunked unless input > 4 KB, then 3500 / 200.

## Built-in rules (47)

| Group            | Rules                                                                                                                                           |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Common PII       | `email` · `phone_e164` · `ssn_us` (validator) · `credit_card` (Luhn) · `ipv4` · `ipv6` · `mac_address`                                          |
| Names            | `person_name_label` · `person_name_honorific` · `person_name` (gazetteer)                                                                       |
| Addresses        | `street_address_us`                                                                                                                             |
| Schools          | `school_name` · `school_name_of` · `school_name_label` · `school_district`                                                                      |
| Documents        | `dob` · `passport_us` · `drivers_license` · `vin` · `mrn` · `graduation_year`                                                                   |
| International ID | `uk_nin` · `ca_sin` (Luhn) · `in_aadhaar` · `sg_nric` · `iban`                                                                                  |
| Academic         | `academic_email`                                                                                                                                |
| Cloud / API keys | `aws_access_key` · `aws_secret_key` · `google_api_key` · `github_token` · `openai_key` · `anthropic_key` · `jwt` · `private_key_block`          |
| Service tokens   | `slack_token` · `stripe_key` · `twilio_sid` · `sendgrid_key` · `mailgun_key` · `discord_token` · `telegram_token` · `npm_token` · `datadog_key` |
| URLs             | `url_with_credentials`                                                                                                                          |
| Crypto wallets   | `ethereum_address` · `bitcoin_address`                                                                                                          |

**Severity-aware dedupe** runs in two passes ([crates/dlp-agent/src/detector.rs](crates/dlp-agent/src/detector.rs)):

1. **Exact duplicate drop** — same `(start, end, rule_id)`. Catches the
   same entity reported by adjacent overlap chunks.
2. **Strict-subset / same-span** — when one finding fully contains another,
   keep the higher-severity one (so a labeled `Name: John Smith` wrapper
   wins over the gazetteer match, but a greedy phone match swallowing an
   SSN is dropped in favor of the SSN). Same-span pairs (e.g. `email` +
   `academic_email` matching the same `.edu` address) keep the more
   specific rule.

Custom rules can be authored at runtime via **Settings → Rules** (persisted
in localStorage) or programmatically via `ScanOptions.extra_rules`. Rust
regex syntax — no lookaround.

## OCR fallback

```
   PDF
    │
    ▼
   pdfjs.getTextContent()
    │
    ├─ ≥ 200 non-whitespace chars  →  use text layer ✔
    │
    └─ near-empty (scanned PDF)    →  render each page to 2× canvas
                                       │
                                       ▼
                                      Tesseract.js worker (eng)
                                       │
                                       ▼
                                      OCR text  →  pipeline continues
```

UI toggle in the PDF tab: `Auto / Always / Never`. Tesseract worker is
lazy-initialised — ~10 MB of language data downloads on first use, cached
forever after.

## Benchmark

`Benchmark` panel below the highlighted view runs `Regex (5 runs)` +
`Web-LLM (1 run)` on the current text and reports time / throughput /
findings count side by side.

```
   Method                                    Time      Throughput  Findings
   Regex (5 runs)                            24 ms     183.9 KB/s   23
   Web-LLM (Qwen2-1.5B-Instruct-q4f16_1)     12.4 s    350 B/s      18

   Shared 14    Regex-only 9    LLM-only 4
```

When the LLM returned 0 findings, the panel surfaces the first chunk's raw
output — tiny models often emit prose-wrapped JSON that the parser couldn't
recover. `parseFindings` falls back to a balanced-bracket scan to extract
JSON from prose; a 0-findings result is almost always genuine ("nothing
extra to flag") rather than a parse miss after that fallback.

## Persistence

These persist in `localStorage` (key prefix `dlp.`):

- `dlp.provider` — full `ProviderState` (provider · model · API key · base
  URL · enabled flag · 8 categories · custom instructions)
- `dlp.ocrMode` — `auto / always / never`
- `dlp.customRules` — user-authored `RuleSpec[]`

Text and PDF files are intentionally **not** persisted — they may contain
sensitive content the user wouldn't expect to linger.

## Caveats

- **Regex syntax is Rust's `regex` crate** — no lookaround. The custom-rule
  editor's JS-side `new RegExp()` check is a sanity check, not authoritative
  validation; truly bad patterns surface as a scan-time error.
- **Tiny LLMs are noisy.** Qwen2 0.5B frequently returns malformed or
  empty JSON. Step up to 1.5B for reliable structured output.
- **Hybrid PDFs** (some pages with text, some scanned) currently use
  whichever extractor produced more chars. A page-by-page interleave would
  be smarter and is a known TODO inside `runner.ts`.
- **WebGPU only**. Web-LLM requires Chrome / Edge / Safari Tech Preview;
  Firefox is gated behind a flag. The provider-settings card surfaces this.
