#!/usr/bin/env sh
# The size of the server's executable without wasmtime, with its runtime alone and with its compiler too.
set -eu
cd "$(dirname "$0")"
repo="$(cd ../.. && (pwd -W 2>/dev/null || pwd))"
cd combined
case "$(uname -s)" in MINGW* | MSYS*) export RUSTFLAGS="-C target-feature=+crt-static" && exe=.exe ;; *) exe= ;; esac
# Not a path with `..`: the linker of Windows takes 260 characters.
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$repo/.test-tmp/wasmtime-trial/combined}"
for variant in "none:" "runtime:host" "runtime-and-compiler:compiler"; do
  cargo build --release --no-default-features --features "${variant#*:}" 
  cp "$CARGO_TARGET_DIR/release/fdash-server-with-wasm-trial$exe" "$CARGO_TARGET_DIR/size-${variant%%:*}$exe"
done
wc -c "$CARGO_TARGET_DIR"/size-*
