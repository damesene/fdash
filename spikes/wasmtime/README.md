# Trial: WebAssembly plugins in wasmtime

Asked before building it (owner decision 2026-12-24: the Rust core ships; WebAssembly plugins should run in
wasmtime inside its executable before the first release). The answers are in ADR-0042 (`Accepted`). Throwaway
code: no part of `rust/`, not built by `pnpm check`.

| Folder                | What                                                                                                                                   |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `host/`               | A plugin process that runs a component in wasmtime behind today's link and JSON-RPC, its calls side by side, and its tests             |
| `checksum/`           | `plugins/checksum` in Rust                                                                                                             |
| `renditions/`         | `plugins/renditions` in Rust with libwebp (features `zenwebp`, `image-webp`: another WebP encoder; `testing`: its parts for the tests) |
| `archive-zip/`        | `plugins/archive-zip` in Rust: `format/`, `plugin/` and `testing/`, the format as a component for the tests                            |
| `pass/`               | The smallest provider: reads through a mount and nests; for the cases that hung with synchronous functions                             |
| `tests/`              | The tests of the three plugins against their Rust forms, both forms on damaged input, side by side calls, memory                       |
| `combined/`           | `fdash-server` with the plugin process as one more mode, for its size only                                                             |
| `plugin-build/`       | Builds the plugins as packages into `.test-tmp/plugin-zip/plugins` (`--out` takes another folder)                                      |
| `sizes.sh`            | Size of the executable without wasmtime, with its runtime, with its compiler too                                                       |
| `core-check.mjs`      | The unchanged Rust core with the test plugin in wasmtime: tasks, streams, a crash, a hang                                              |
| `zip-core-check.mjs`  | The same core with the zip plugin in Rust: listing, 32 MiB read, an archive in an archive, pack, unpack                                |
| `compare-formats.mjs` | What today's renditions plugin and the Rust one make of every kind of picture                                                          |

The executable of `host/` stands in for Node (`FDASH_NODE`), so the core runs unchanged: a `.wasm` entry runs in
wasmtime, anything else becomes the real Node (tried on Linux; on Windows only with WebAssembly plugins). The core
gives its children no variables, so its settings are lines of `fdash-wasm-host.conf` beside the executable:
`node=<path>`, `cache=<folder for compiled components>`, `memory-megabytes=<limit>`.

```sh
(cd host && cargo test)                          # the world, waiting, cancelling, the memory limit, traps, the checked cache
node plugin-build/build-plugins.mjs              # all, or the named ones; needs clang for renditions (below)
(cd host && cargo build --release)
```

The tests need the components, the executable of `host/` in the folder they look in, `tsc -b`, and those of the renditions
the built JavaScript plugin (`pnpm --filter @fdash-app/plugin-renditions build`):

```sh
node spikes/wasmtime/plugin-build/build-plugins.mjs
target="$(pwd -W 2>/dev/null || pwd)/.test-tmp/plugin-zip/target-host"  # absolute: a relative one is too long for link.exe
(cd spikes/wasmtime/host && CARGO_TARGET_DIR="$target" cargo build --release)
pnpm exec tsc -b && pnpm exec vitest run --config spikes/wasmtime/vitest.config.ts
```

libwebp is C. Its compiler is any clang with the WebAssembly target: the one in the `PATH`, the one named by
`CC_wasm32_unknown_unknown=<path>/clang` and `AR_wasm32_unknown_unknown=<path>/llvm-ar`, or a pinned one that
`build-plugins.mjs --fetch-clang` puts into `node_modules/.cache`. `renditions/libc/` holds the
headers it needs, two of them (`*mmintrin.h`) copied from Emscripten 6.0.0.

How large the plugin's memory grows, and what it makes, without a core:

```sh
cd host && cargo run --release --example render_files -- <server.wasm> <longer edge> <folder for the results> <pictures>
```

The three forms of the same plugins are compared by the benchmark (docs/benchmarks.md "Plugins as WebAssembly").

## Measuring

Only on an idle machine. The core is the finished build of 2c384b34 in every form, so only the plugins differ. On
Linux from the image `fdash-bench` built at that commit:

```sh
node spikes/wasmtime/plugin-build/build-plugins.mjs --out .test-tmp/wasmtime-trial checksum renditions
tar -c spikes/wasmtime/Dockerfile spikes/wasmtime/measure.sh spikes/wasmtime/host/Cargo.* spikes/wasmtime/host/src \
  spikes/wasmtime/host/tests tooling/wasm-test-plugin/plugin.wasm tooling/bench/src .test-tmp/wasmtime-trial/plugins |
  docker build -t fdash-bench-wasm -f spikes/wasmtime/Dockerfile -
docker run --rm --init -v fdash-bench-wasm:/bench fdash-bench-wasm --smoke    # does everything run?
docker run --rm --init -v fdash-bench-wasm:/bench fdash-bench-wasm            # the comparison, /bench/out
```

`measure.sh` runs what exists in all three forms first, then the ZIP plugin, which exists only as JavaScript: its
figures are the "before" of its rewrite.
