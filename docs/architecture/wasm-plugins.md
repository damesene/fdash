# WebAssembly plugins (M5, layer 8)

Part of the [architecture overview](../architecture.md).

ADR-0037. A plugin with `entry.runtime: "wasm"` names a `.wasm` component built against
`fdash:plugin@0.5.0` for `wasm32-unknown-unknown`. The core, install, `ForkPluginHostPool` and the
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
