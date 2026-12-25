# ADR-0037: The WebAssembly component loader in the plugin process

- **Status:** Superseded by ADR-0042: components run in wasmtime, and the loader of this ADR was removed on 2026-12-25
  (accepted under owner delegation, 2026-12-22)
- **Date:** 2026-12-22

## Context

OQ-6 (option B) and ADR-0023 put WebAssembly plugins next to JavaScript plugins behind one
interface: a manifest with `entry.runtime: "wasm"` names a `.wasm` component built against the WIT
package `fdash:plugin` in `packages/contracts/wit`, and it must run in the plugin host and in a job's
plugin sandbox (ADR-0013, ADR-0024) with the same handshake and the same JSON-RPC interface, so the
core cannot tell the runtimes apart. The spike (`docs/progress/m5-spike-oq6.md`) ran Rust components
through `jco transpile` output in the Node sandbox: start and memory like JavaScript, no WASI, no
native code. Node 26 has no native component model, so a component needs generated JavaScript glue
(the canonical ABI) and its core modules. Constraints: one interface, no native addons, works
offline, the plugin process keeps its permission model (read access to the app and the plugin
folder, no writes, no workers, no child processes).

## Decision

1. **The plugin process loads the component itself.** `apps/plugin-host` checks the entry's
   extension (the core accepts `.wasm` only with `runtime: "wasm"`, `checkManifest`). For a
   component it runs jco's bindings generator on the component's bytes in memory
   (`apps/plugin-host/src/wasm/bindgen.ts`), checks the world (only `fdash:plugin/*` imports, exports
   of this package version, `lifecycle` present), compiles the core modules, imports the glue as a
   `data:` module and returns the same `PluginModule` a JavaScript entry exports
   (`wasm-plugin.ts`). `PluginProcess`, the handshake, the method tables, the streams and every
   process limit are unchanged; `ForkPluginHostPool` and the sandbox launchers start a Wasm plugin
   exactly like a JavaScript one.
2. **The generator is `@bytecodealliance/jco-transpile`, pinned exactly (0.26.0),** a dependency of
   `apps/plugin-host` only. The loader instantiates the generator component that the package
   vendors (`vendor/js-component-bindgen-component*`) with its own WASI stubs (no filesystem,
   environment or clock; stderr only), because jco's WASI shims start worker threads, which the
   permission model forbids. The package's optimiser (binaryen), minifier (oxc-minify, a native
   addon), WASI shims and component runtime are never loaded and are removed from the install by
   `pnpm-workspace.yaml` overrides. Generator options are those of `jco transpile --instantiation
   sync --async-mode jspi` without minification.
3. **JSPI for waiting.** Every host request (imports with a result) is an async import and every
   guest export an async export, so a component calls `kv.get` or `bytes.read` synchronously while
   the glue suspends on the host's promise (`WebAssembly.Suspending` and `WebAssembly.promising`,
   on by default in Node 26). One-way imports (`log.write`, `job.progress`, `bytes.cancel`,
   `bytes.abort`) are synchronous. jco runs one export of an instance at a time; later calls wait. (Of synchronous components, as they were then. Since the amendment of ADR-0023 of 2026-12-24 the functions are asynchronous and calls overlap.)
4. **Values are converted with generated tables.** `tooling/wit-codegen` also emits
   `COMPONENT_TYPES`, `COMPONENT_IMPORTS` and `COMPONENT_EXPORTS` (`plugin-runtime-component*.ts`
   in `@fdash-app/contracts`, under `pluginRuntime`): every record, enum and variant and every function
   in the form jco gives a component. `component-values.ts` converts between that form and the JSON
   form: `bigint` and safe-integer numbers, kebab-case and camelCase enum values and variant tags,
   JSON text and JSON values for `json`, `undefined` and absent or `null` options. A host failure
   reaches the component as the `err` of its result (jco's `payload`), a component's `err` reaches
   the core as the same `plugin-error` a JavaScript plugin throws.
5. **A trap ends the plugin process.** A Rust panic, `unreachable` or an out-of-bounds access
   poisons the instance, so the loader treats it like a JavaScript plugin's uncaught error: the
   process logs it and ends; the core sees a crash (restart with backoff, auto-disable after
   repeated crashes, a task fails with `crashed`). Hangs are ended by the existing timeouts and
   kills; there is no in-process interruption for either runtime.
6. **The contract.** A Rust test plugin (`tooling/wasm-test-plugin`, the twin of the JavaScript test
   plugin, committed as `plugin.wasm` with its source and `build.sh`) runs through the same process
   tests as the JavaScript one (`plugin-isolation.process.test.ts`, `plugin-tasks.process.test.ts`:
   commands, timeouts and kills of a hanging host, crash and restart with auto-disable, tasks with
   file streams, questions, kv, plans, a crashing and a cancelled task, denied roots). Only the
   process id and write probes stay JavaScript-only: a component has no process and no file access
   to try.

## Alternatives considered

- **`jco transpile` when the plugin is built, glue shipped in the package:** no generator in fdash,
  but the package then carries JavaScript that runs with a JavaScript plugin's rights, the entry is
  no longer the component a later core (ADR-0021) or another host runs, and the glue would be tied
  to the jco version of each author. Rejected.
- **Transpiling at install time (server or a job) into a cache the plugin process reads:** saves
  about 0.4 s and about 70 MB of retained memory per Wasm plugin process (below), but needs a cache
  folder readable by every sandbox, invalidation by component digest and jco version, built-in
  plugins handled at image build, and wiring in the server; the generator would also run on
  untrusted bytes outside the sandbox. Kept as the optimisation if Wasm plugins become common: the
  loader's input stays the component, so it is a cache in front of `generateBindings`.
- **The full `@bytecodealliance/jco` CLI package:** brings rolldown, TypeScript, componentize-js and
  binaryen (well over 100 MB); `jco-transpile` is its transpile part.
- **jco's own `transpile()` API:** reads the component from disk and loads oxc-minify and the WASI
  shims (worker threads) at import; not possible under the permission model.
- **An own component loader (parse the binary, lift and lower in TypeScript):** no dependency, but
  the component binary format and the canonical ABI are large and move with the spec; jco is the
  reference implementation for JavaScript hosts.
- **Fine-grained interruption of a running component (fuel, epoch):** not available through jco;
  process kills cover both runtimes the same way.

## Consequences

- A Wasm plugin is a `.wasm` component in the plugin folder and nothing else; the core, the
  manifest checks, install, the plugin host pool and the sandboxes treat it like a JavaScript
  plugin. Built against `fdash:plugin@0.4.0`; a component of another package version is refused at
  load with a message (the host serves one package version today, ADR-0023).
- Measured on the development machine (i3-9100, Node 26.15, the 145 KB test component): loading
  takes about 0.4 to 0.5 s (generator start about 0.1 s, bindings about 0.3 s, compile and import
  the rest), calls cost as for JavaScript, and a Wasm plugin process retains about 110 MB RSS
  after the load against about 40 MB for an idle process: the generator's compiled code and
  allocator pages (repeated loads in one process do not grow it). Not yet in
  `pnpm measure:plugin-memory`.
- Components target `wasm32-unknown-unknown` (no WASI); a component importing anything outside
  `fdash:plugin` is refused. Linear memory is not covered by V8's heap flags; plugin processes have
  no memory cap of their own today for either runtime.
- Cancellation reaches a component only as `cancelled` failures of its host calls (no
  `ctx.signal`); a busy loop is ended by the job's kill or the host's call timeout.
- Errors in the generated glue carry a `data:` URL in their stack; fdash logs only messages.
- `jco-transpile` updates are deliberate: the generator options, the vendored file names and the
  WASI imports of the generator are checked by the loader tests and the process tests.
- Pages (frame UIs) stay JavaScript in the browser; this loader is for server code only.
