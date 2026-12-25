#!/usr/bin/env sh
# Builds the Rust guest against packages/contracts/wit and checks the WIT with the reference tools
# (ADR-0023). Local only: needs ~/.cargo/bin with the wasm32-unknown-unknown target and
# `cargo install wasm-tools`. CI has neither; `pnpm check` covers the WIT with Node only.
set -eu
cd "$(dirname "$0")"
export PATH="$HOME/.cargo/bin:$PATH"
out=../../.test-tmp/wit-rust-guest
mkdir -p "$out"

# 1. The reference parser reads the package, and the Node generator reads the same model.
wasm-tools component wit ../../packages/contracts/wit > "$out/package.wit"
wasm-tools component wit --json ../../packages/contracts/wit | node cross-check.mjs

# 2. A Rust guest compiles against the WIT and becomes a valid component.
cargo build --release --target wasm32-unknown-unknown
wasm-tools component new target/wasm32-unknown-unknown/release/fdash_wit_rust_guest.wasm -o "$out/guest.wasm"
wasm-tools validate "$out/guest.wasm"
wasm-tools component wit "$out/guest.wasm" | sed -n '/^world/,/^}/p'
echo "Component: $out/guest.wasm ($(wc -c < "$out/guest.wasm") bytes)"
