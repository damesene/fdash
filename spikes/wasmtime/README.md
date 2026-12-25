# Trial: WebAssembly plugins in wasmtime

Asked before building it (owner decision 2026-12-24: the Rust core ships; WebAssembly plugins should run in
wasmtime inside its executable before the first release). The answers are in ADR-0042 (`Accepted`). Throwaway
code: no part of `rust/`, not built by `pnpm check`. The plugins themselves have moved to `plugins/`, their build and their
tests to `tooling/rust-plugins` (docs/testing.md "Plugins in Rust").

| Folder                | What                                                                                                                       |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `host/`               | A plugin process that runs a component in wasmtime behind today's link and JSON-RPC, its calls side by side, and its tests |
| `combined/`           | `fdash-server` with the plugin process as one more mode, for its size only                                                 |
| `sizes.sh`            | Size of the executable without wasmtime, with its runtime, with its compiler too                                           |
| `core-check.mjs`      | The unchanged Rust core with the test plugin in wasmtime: tasks, streams, a crash, a hang                                  |
| `zip-core-check.mjs`  | The same core with the zip plugin in Rust: listing, 32 MiB read, an archive in an archive, pack, unpack                    |
| `compare-formats.mjs` | What the JavaScript form of the renditions plugin and the Rust one make of every kind of picture                           |

The executable of `host/` stands in for Node (`FDASH_NODE`), so the core runs unchanged: a `.wasm` entry runs in
wasmtime, anything else becomes the real Node (tried on Linux; on Windows only with WebAssembly plugins). The core
gives its children no variables, so its settings are lines of `fdash-wasm-host.conf` beside the executable:
`node=<path>`, `cache=<folder for compiled components>`, `memory-megabytes=<limit>`.

```sh
(cd host && cargo test)                          # the world, waiting, cancelling, the memory limit, traps, the checked cache
(cd host && cargo build --release)
```

libwebp is C. Its compiler is any clang with the WebAssembly target: the one in the `PATH`, the one named by
`CC_wasm32_unknown_unknown=<path>/clang` and `AR_wasm32_unknown_unknown=<path>/llvm-ar`, or a pinned one that
`node tooling/rust-plugins/build-plugins.mjs --fetch-clang` puts into `node_modules/.cache`. `plugins/renditions/libc/` holds the
headers it needs, two of them (`*mmintrin.h`) copied from Emscripten 6.0.0.

How large the plugin's memory grows, and what it makes, without a core:

```sh
cd host && cargo run --release --example render_files -- <server.wasm> <longer edge> <folder for the results> <pictures>
```

The forms of the plugins are compared by the benchmark (docs/benchmarks.md "Plugins as WebAssembly"). The image and the script that
measured `host/` in Node's place, and the smallest provider (`pass/`) with its test on the Node core, are in the git history,
before the Node core was removed.
