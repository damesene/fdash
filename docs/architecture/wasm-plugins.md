# WebAssembly plugins (M5, layer 8)

Part of the [architecture overview](../architecture.md).

A plugin with `entry.runtime: "wasm"` names a `.wasm` component built against `fdash:plugin@0.6.1` for
`wasm32-unknown-unknown`. The core runs it in wasmtime (below), never in Node: `apps/plugin-host` is for plugins in
JavaScript alone. Until 2026-12-25 it ran components too, through jco (ADR-0037). The core's side, the package, the
handshake and the messages are the same for both kinds. The functions of the WIT are `async func` (ADR-0023,
amendment 2026-12-24), so the calls of a component run side by side wherever they wait for the core. A trap ends the
plugin process like a JavaScript plugin's uncaught error (a crash for the core). `tooling/wasm-test-plugin` (Rust,
committed `plugin.wasm` and `build.sh`) is the twin of the JavaScript test plugin.

## In wasmtime

ADR-0042. The crate `fdash-wasm-host` runs a component in wasmtime, in a process of the core's own
executable: `--fdash-plugin=<id>` for a plugin host or a sandbox, as the entry ends in `.wasm`
(`adapters/src/plugins/wasm_program.rs`). Hosts, sandboxes, handshake, time limits, crash counting and
kills are those of JavaScript plugins, which still start Node.

- **Versions** (ADR-0020). A component names the version of the plugin API it was built for in every import and
  export. The host links its functions under the names of the component (`imports.rs`), when they are of its own line and
  not newer (`ComponentApi`, `application/src/plugins/api_version.rs`): the host 0.6.1 runs what was built for 0.6.0.
  The install applies the same rule to the file (`adapters/src/plugins/package/component_check.rs`), so one built for
  another version is refused there. It reads the file in pieces and within limits (1,000 imports and exports, 100
  components inside each other, 16 MB for a section outside the modules). What else may keep a component from starting
  shows at its start.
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
