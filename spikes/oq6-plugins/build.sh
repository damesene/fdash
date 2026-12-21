#!/usr/bin/env bash
# Builds every variant of the spike plugin into dist/. Needs Rust (rustup, wasm32-unknown-unknown)
# and `npm install` in this directory. Prints the wall time of each step.
set -euo pipefail
cd "$(dirname "$0")"
export PATH="$HOME/.cargo/bin:$PATH" CARGO_TARGET_DIR="$PWD/.build/cargo" TMPDIR="$PWD/.build/tmp"
mkdir -p "$TMPDIR" dist/js-native dist/js-pure dist/js-wasm dist/rust
step() { local s e; s=$(date +%s%N); "$@" >/dev/null; e=$(date +%s%N); awk -v n="$STEP" -v d="$((e - s))" 'BEGIN { printf "%-28s %6.1f s\n", n, d / 1e9 }'; }
STEP="js-native (esbuild)" step npx esbuild plugins/js/native.ts --bundle --format=esm --platform=node --minify --outfile=dist/js-native/plugin.js --log-level=warning
STEP="js-pure (esbuild)" step npx esbuild plugins/js/pure.ts --bundle --format=esm --platform=node --minify --outfile=dist/js-pure/plugin.js --log-level=warning
STEP="js-wasm entry (esbuild)" step npx esbuild plugins/js-wasm/component.ts --bundle --format=esm --platform=neutral --minify --outfile=dist/js-wasm/component.js --log-level=warning
STEP="rust (cargo build)" step bash -c "cd plugins/rust && cargo build --release --target wasm32-unknown-unknown --quiet"
STEP="rust (jco new)" step npx jco new .build/cargo/wasm32-unknown-unknown/release/fdash_spike_plugin.wasm -o dist/rust/plugin.component.wasm
STEP="rust (jco transpile)" step npx jco transpile dist/rust/plugin.component.wasm -o dist/rust/js --name plugin --no-namespaced-exports
STEP="js-sm (componentize)" step npx jco componentize dist/js-wasm/component.js --wit wit/plugin.wit --world-name plugin --disable all -o dist/js-wasm/plugin.sm.component.wasm
STEP="js-sm (jco transpile)" step npx jco transpile dist/js-wasm/plugin.sm.component.wasm -o dist/js-wasm/sm --name plugin --no-namespaced-exports
STEP="js-qjs (componentize)" step npx jco componentize dist/js-wasm/component.js --wit wit/plugin.wit --world-name plugin --backend qjs --backend-qjs-disable-async --backend-qjs-stub-wasi -o dist/js-wasm/plugin.qjs.component.wasm
STEP="js-qjs (jco transpile)" step npx jco transpile dist/js-wasm/plugin.qjs.component.wasm -o dist/js-wasm/qjs --name plugin --no-namespaced-exports
