# Trial: WebAssembly plugins in wasmtime

Asked before building it (owner decision 2026-12-24: the Rust core ships; WebAssembly plugins should run in
wasmtime inside its executable before the first release). The answers are in ADR-0042 (`Accepted`). Throwaway
code: no part of `rust/`, not built by `pnpm check`. The plugins themselves have moved to `plugins/`, their build and their
tests to `tooling/rust-plugins` (docs/testing.md "Plugins in Rust").

| Folder                | What                                                                                                                       |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `host/`               | A plugin process that runs a component in wasmtime behind today's link and JSON-RPC, its calls side by side, and its tests |
| `renditions/`         | The notices of `plugins/renditions` in Rust, until that form ships                                                         |
| `pass/`               | The smallest provider: reads through a mount and nests; for the cases that hung with synchronous functions                 |
| `tests/`              | A provider's calls side by side in Node, in both forms; the tests of the three plugins are in `tooling/rust-plugins/tests` |
| `combined/`           | `fdash-server` with the plugin process as one more mode, for its size only                                                 |
| `sizes.sh`            | Size of the executable without wasmtime, with its runtime, with its compiler too                                           |
| `core-check.mjs`      | The unchanged Rust core with the test plugin in wasmtime: tasks, streams, a crash, a hang                                  |
| `zip-core-check.mjs`  | The same core with the zip plugin in Rust: listing, 32 MiB read, an archive in an archive, pack, unpack                    |
| `compare-formats.mjs` | What today's renditions plugin and the Rust one make of every kind of picture                                              |

The executable of `host/` stands in for Node (`FDASH_NODE`), so the core runs unchanged: a `.wasm` entry runs in
wasmtime, anything else becomes the real Node (tried on Linux; on Windows only with WebAssembly plugins). The core
gives its children no variables, so its settings are lines of `fdash-wasm-host.conf` beside the executable:
`node=<path>`, `cache=<folder for compiled components>`, `memory-megabytes=<limit>`.

```sh
(cd host && cargo test)                          # the world, waiting, cancelling, the memory limit, traps, the checked cache
(cd host && cargo build --release)
```

The test in `tests/` needs the component of `pass/` and `tsc -b`:

```sh
(cd spikes/wasmtime/pass && cargo build --release --target wasm32-unknown-unknown)
mkdir -p .test-tmp/plugin-zip/plugins/pass
cargo run --release --manifest-path tooling/rust-plugins/component/Cargo.toml -- \
  spikes/wasmtime/pass/target/wasm32-unknown-unknown/release/fdash_pass_trial.wasm .test-tmp/plugin-zip/plugins/pass/server.wasm
pnpm exec tsc -b && pnpm exec vitest run --config spikes/wasmtime/vitest.config.ts
```

libwebp is C. Its compiler is any clang with the WebAssembly target: the one in the `PATH`, the one named by
`CC_wasm32_unknown_unknown=<path>/clang` and `AR_wasm32_unknown_unknown=<path>/llvm-ar`, or a pinned one that
`node tooling/rust-plugins/build-plugins.mjs --fetch-clang` puts into `node_modules/.cache`. `plugins/renditions/libc/` holds the
headers it needs, two of them (`*mmintrin.h`) copied from Emscripten 6.0.0.

How large the plugin's memory grows, and what it makes, without a core:

```sh
cd host && cargo run --release --example render_files -- <server.wasm> <longer edge> <folder for the results> <pictures>
```

The three forms of the same plugins are compared by the benchmark (docs/benchmarks.md "Plugins as WebAssembly").

## Measuring

Only on an idle machine. The core is the finished build of 2c384b34 in every form, so only the plugins differ. On
Linux from the image `fdash-bench` built at that commit, once `checksum` and `renditions` both ship in Rust (their manifests
name the component):

```sh
node tooling/rust-plugins/build-plugins.mjs checksum renditions
for id in checksum renditions; do
  mkdir -p .test-tmp/wasmtime-trial/plugins/$id
  cp -r plugins/$id/manifest.json plugins/$id/dist .test-tmp/wasmtime-trial/plugins/$id/
done
tar -c spikes/wasmtime/Dockerfile spikes/wasmtime/measure.sh spikes/wasmtime/host/Cargo.* spikes/wasmtime/host/src \
  spikes/wasmtime/host/tests tooling/wasm-test-plugin/plugin.wasm tooling/bench/src .test-tmp/wasmtime-trial/plugins |
  docker build -t fdash-bench-wasm -f spikes/wasmtime/Dockerfile -
docker run --rm --init -v fdash-bench-wasm:/bench fdash-bench-wasm --smoke    # does everything run?
docker run --rm --init -v fdash-bench-wasm:/bench fdash-bench-wasm            # the comparison, /bench/out
```

`measure.sh` runs what exists in all three forms first, then the ZIP plugin, which exists only as JavaScript: its
figures are the "before" of its rewrite.
