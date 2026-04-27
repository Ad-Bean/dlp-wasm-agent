#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
wasm-pack build "$ROOT/crates/dlp-agent" \
  --target web \
  --release \
  --out-dir "$ROOT/web/wasm"
echo "Built WASM → $ROOT/web/wasm"
