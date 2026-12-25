#!/usr/bin/env sh
# Builds the WebAssembly test plugin into plugin.wasm (ADR-0037). Local only: needs ~/.cargo/bin
# with the wasm32-unknown-unknown target and wasm-tools. CI has neither and uses the committed file;
# rebuild and commit it after changing src/lib.rs or the WIT (`pnpm check` fails while the
# committed component targets another WIT package version).
set -eu
cd "$(dirname "$0")"
export PATH="$HOME/.cargo/bin:$PATH"
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-../../.test-tmp/wasm-test-plugin}"
cargo build --release --target wasm32-unknown-unknown --locked
wasm-tools component new "$CARGO_TARGET_DIR/wasm32-unknown-unknown/release/fdash_wasm_test_plugin.wasm" -o plugin.wasm
wasm-tools validate plugin.wasm
# Which sources it was made from: `pnpm check` compares them (tooling/api-guard/src/component-seal.ts).
node --conditions=@fdash-app/source ../api-guard/src/seal-component.ts
wasm-tools component wit plugin.wasm | sed -n '/^world/,/^}/p'
echo "Component: plugin.wasm ($(wc -c < plugin.wasm) bytes)"
