# WebAssembly plugins (M5, layer 8)

Part of the [architecture overview](../architecture.md).

The core runs them in wasmtime ("In wasmtime"). `apps/plugin-host` can run them too, in Node through jco, as
the former Node core did (the next paragraph); the core no longer asks it to. The core's side, the package and the
messages are the same.

ADR-0037. A plugin with `entry.runtime: "wasm"` names a `.wasm` component built against
`fdash:plugin@0.5.0` for `wasm32-unknown-unknown`. The core, install, `ChildPluginHostPool` and the
sandbox launchers do not distinguish it: the same `apps/plugin-host` entry runs it, and
`PluginProcess` serves it over the same handshake and method tables. Only the loading differs
(`apps/plugin-host/src/wasm/`): `main.ts` picks the loader by the entry's extension;
`bindgen.ts` runs jco's bindings generator (vendored as a component in
`@bytecodealliance/jco-transpile`, pinned, with own WASI stubs because jco's shims need worker
threads) on the component's bytes; `wasm-plugin.ts` checks the world (only `fdash:plugin` imports,
this package version, `lifecycle` exported), compiles the core modules, imports the glue as a
`data:` module and returns the same `PluginModule` a JavaScript entry exports. The functions of the WIT
are `async func` (ADR-0023, amendment 2026-12-24), so the calls of a component run side by side
wherever they wait for the core. `component-values.ts` converts values with the generated tables `COMPONENT_TYPES`,
`COMPONENT_IMPORTS` and `COMPONENT_EXPORTS` (`plugin-runtime-component*.ts`, from
`tooling/wit-codegen`): `bigint` for 64-bit integers, kebab-case enum values and tags, JSON text
for `json`, `undefined` for absent options. A trap ends the plugin process like a JavaScript
plugin's uncaught error (a crash for the core). `tooling/wasm-test-plugin` (Rust, committed
`plugin.wasm` and `build.sh`) is the twin of the JavaScript test plugin; the plugin process tests
run both through the same assertions. Loading takes about 0.5 s and a Wasm plugin process keeps
about 110 MB RSS (ADR-0037); a cache of generated bindings is the planned optimisation.

## In wasmtime

ADR-0042. The crate `fdash-wasm-host` runs a component in wasmtime, in a process of the core's own
executable: `--fdash-plugin=<id>` for a plugin host or a sandbox, as the entry ends in `.wasm`
(`adapters/src/plugins/wasm_program.rs`). Hosts, sandboxes, handshake, time limits, crash counting and
kills are those of JavaScript plugins, which still start Node.

- **Calls** run side by side on one thread, in one `Store::run_concurrent` (`session.rs`); another thread
  watches the link, so a plugin in an endless loop still ends with it. Values are converted by the
  component's own types and the generated method tables (`calls.rs`, `values.rs`); only `bytes` is bound
  statically (`streams.rs`).
- **Memory**: `plugins.maxWasmMegabytes` (512) bounds all memories and tables of the plugin together.
  Growing beyond it is a trap, and a trap ends the process (exit code 70): a crash for the core. So does
  a plugin that is more than 64 MiB of messages ahead of the core, passes more than 64 MB in all calls that wait
  or more than 256 MB of values in one call or answer (`pending.rs`), or has more than 10,000 calls waiting. It may have
  1,024 outgoing streams open. When the reader of one leaves, the plugin does not hear of it: what it writes is thrown
  away, and the stream is open until the plugin ends it.
- **Compiling** (`compiled_plugins.rs`, `compiler_process.rs`, wasm-host `compiler.rs`): the server reads
  the component and sends it to `fdash-server --fdash-compile-plugin`, a process that compiles this one and
  ends. It has five minutes and 1 GiB of memory. Two seconds after its start the server does this for every enabled plugin, one
  after another at low priority (`PluginHostCoordinator::prepare`); a plugin needed earlier is
  compiled beside that one, but at most two are at a time, so it may wait for others that are needed too.
- **The compiled file** is `<config>/cache/plugins/<name>.cwasm`; the name is a SHA-256 of the component and
  of wasmtime's version and settings. It is native code, so it begins with an HMAC. The key is made of a
  random one in the server's memory and the file's name, and goes to the plugin's process over its link
  (`$/compiled`, before `lifecycle.hello`), through the job's `start` message for a sandbox. The process
  loads the very bytes it checked (`fdash_os::compiled_plugin`, the only `unsafe` step).
- The server checks the file when it hands it out and its size or time changed (`compiled_plugins/files.rs`): a
  damaged or foreign one is compiled again with a warning. The first use after a start removes the files of the last run.
- A plugin that does not compile fails as one that does not load (`PLUGIN_ERROR`, `loadFailed`) and is not compiled
  again until it changes or the server restarts. When the machine is to blame (no room, no memory, a file
  that cannot be read now, a background compile that took too long) the reason is
  `unavailable`, which does not count against the plugin (`compiled_plugins/refusal.rs`). A job with
  such a plugin waits for the compiler before its worker starts, and can be cancelled meanwhile.
