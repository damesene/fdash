# ADR-0023: Plugin runtime interface in WIT

- **Status:** Accepted (decided under owner delegation, 2026-12-22)
- **Date:** 2026-12-21

## Context

OQ-6 was decided on 2026-12-21 (option B, spike `docs/progress/m5-spike-oq6.md`): JavaScript
plugins run natively in the Node sandbox, compiled-language plugins (Rust) run as WebAssembly
components in the same sandbox, and the runtime interface is defined once in WIT, with the
TypeScript SDK types and the transport zod schemas generated from it. The owner also asked that a
later core in another language keeps plugins working, so nothing in the interface or the SDK may be
Node-specific. The spike listed what WIT and zod do not share: bytes, 64-bit integers, unions, value
constraints, and the cost of fine-grained records through `jco`'s glue. This ADR fixes the
conventions that close those gaps and how they are enforced.

## Decision

**One definition.** `packages/contracts/wit/` holds the package `fdash:plugin@<version>`:

- `types`: shared data types (paths, entries, plans, reports, errors, ids);
- host interfaces (plugin imports, world `base`): `log`, `kv`, `settings`, `source`, `files`,
  `outputs`, `job`, `http`, and `bytes` (marked `@local`: implemented inside the plugin process by
  the runtime over the process link, never a message);
- guest interfaces (plugin exports): `lifecycle` (handshake and activation, required, in `base`),
  `events`, `commands`, `columns`, `settings-validation`, `tasks`, `vfs`, `operations` (optional,
  in `plugin`);
- worlds `base` (all imports plus `lifecycle`) and `plugin` (`base` plus every guest interface). A
  Wasm plugin targets its own world: `include fdash:plugin/base` plus the exports it contributes.

**Generated and committed** by `tooling/wit-codegen` (`pnpm gen:plugin-runtime`, Node only, then
Biome): `packages/contracts/src/generated/` (data types, host and guest interface types with the
aggregates `PluginHostImports` and `PluginGuestExports`, zod schemas, the method tables
`HOST_METHODS` and `GUEST_METHODS` with parameter and result schemas, `PLUGIN_RUNTIME_VERSION`, and
a test that every schema infers exactly the generated type), exported from `@fdash-app/contracts` as the
namespace `pluginRuntime`; and `packages/plugin-sdk/src/generated/runtime-types.ts`, the SDK's
re-export of every type. A staleness test in `pnpm check` regenerates in memory and compares
(ignoring formatting; under 100 ms). JSON Schema comes from the zod schemas through the existing
conversion test, which now covers the namespace and every method.

**Parser.** The generator has its own parser for the WIT subset below (lexer, parser and resolver
with the convention checks, about 650 lines), not the Rust `wit-parser`: CI has no Rust, the npm
route to `wasm-tools` (`jco` with `jco-transpile`, binaryen, rolldown and componentize-js, well over
100 MB in the spike) is far heavier than the need, and a parser that knows only the allowed subset
is also the convention check. It is cross-checked locally against the reference parser:
`tooling/wit-rust-guest/build.sh` runs `wasm-tools component wit --json` and compares function
signatures and type bodies with the generator's model, and builds a Rust guest with `wit-bindgen`.

**Conventions** (the generator rejects anything else with the file and line):

| WIT                          | JSON on the wire and TypeScript                                                                                                                                                                                                                                                                                                        |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| names                        | kebab-case WIT becomes camelCase for fields, parameters, functions, enum values and variant tags; PascalCase for types. Names that are WIT keywords are written `%name`.                                                                                                                                                               |
| `bool`, `string`, `f64`      | boolean, string, number. `f32` and `char` are rejected.                                                                                                                                                                                                                                                                                |
| `u8` to `u32`, `s8` to `s32` | integer with the type's range.                                                                                                                                                                                                                                                                                                         |
| `u64`, `s64`                 | a JSON number and TypeScript `number`, limited to the safe integers (`z.int()`); sizes and offsets above 2^53 are refused at the boundary. The Wasm loader converts to and from `bigint`.                                                                                                                                              |
| `record`                     | object; an `option<T>` field may be absent (`field?: T`), `null` is not accepted for it. Unknown fields are stripped, so added fields stay compatible on the wire.                                                                                                                                                                     |
| `enum`                       | string union of the camelCase case names.                                                                                                                                                                                                                                                                                              |
| `variant`                    | `{ tag, val }` (`val` absent for a case without payload): the shape `jco` gives JavaScript and Rust's adjacently tagged serde form.                                                                                                                                                                                                    |
| `option<T>` outside a field  | `T` or `null` (results, list elements, payloads). `option<option<T>>` is rejected.                                                                                                                                                                                                                                                     |
| `list<T>`                    | array. `list<u8>` (bytes) only in `@local` interfaces; elsewhere a `stream-id`.                                                                                                                                                                                                                                                        |
| `type json = string`         | the one special alias: an embedded JSON value on the wire and in TypeScript (`JsonValue`), JSON text inside a Wasm component.                                                                                                                                                                                                          |
| functions                    | a request returns `result<T, plugin-error>` or `result<_, plugin-error>` (`null` result); a function with no result is a one-way notification. Any other return type is rejected. **`async func`** (amendment 2026-12-24): every guest function, and every host function with a result; a host function without one is a plain `func`. |
| parameters                   | named parameters on the wire (`params` lists their order); positional in TypeScript, a trailing `option` parameter is optional.                                                                                                                                                                                                        |
| rejected                     | `tuple`, `flags`, `resource`, `own`, `borrow`, `future`, `stream`, feature gates (`@since`, `@unstable`), recursive types (WIT has none), `result` outside a return type, the same type name in two interfaces (TypeScript names are flat).                                                                                            |

WIT has no value constraints (patterns, lengths): they stay in the core's own contracts, checked
where the runtime DTOs are mapped to domain types. Docs (`///`) become TSDoc.

**Calls.** Guest functions that act for a user take `call: call-info { id, caller }` first (caller
identity, ADR-0020). Host functions that act for such a call take `call: call-id`, the id of the
host's JSON-RPC request; the host maps it to the caller (`kv` scope `user`), the job (progress,
questions) and the allowed paths. Expected failures are `plugin-error { code, message, details? }`;
in TypeScript a host function rejects and a plugin throws (or rejects with) an error carrying it.

**Transport.** `contracts/src/plugins/runtime-envelope.ts`: JSON-RPC 2.0 over `MessageTransport` in
both directions, numeric ids, named params, error code `-32000` with the `plugin-error` in `data`,
`-32800` for cancelled; transport notifications `$/cancel { id }` and `$/stream { call, stream }`.
A receiver reads the envelope first and then the method's schemas from the tables.

**Bytes.** Never in a message (ADR-0014). Host to plugin: a request answers with a `stream-id`
(`source.read`, `files.read`, `http.fetch`'s body) and the host writes the stream after the answer.
Plugin to host: the plugin opens its stream with `bytes.open(call)`, which the runtime announces at
once with `$/stream`, so the host consumes it while the plugin writes (a plugin blocked on
backpressure before its result would otherwise deadlock); the result names the same stream
(`vfs.read`), or `outputs.begin` names it before writing.

**Versions.** The WIT package version is the plugin API version: `PLUGIN_RUNTIME_VERSION` equals
`PLUGIN_API_VERSION` of the SDK (tested). The handshake (`lifecycle.hello`) carries the versions the
host implements and the capabilities it offers (ADR-0020). Within a package version nothing changes
shape: a Wasm component is compiled against exact record layouts, so an added field or case breaks
it. New features arrive as new interfaces or functions in a new package version, and a host serves
every package version it supports side by side; fields whose values grow over time (layout,
pointer, event names, capabilities) are strings, not enums.

**Neutral.** Nothing in the interface or the SDK is Node-specific (bytes are `Uint8Array`, streams
are ids). `tooling/architecture/src/plugin-sdk-neutral.test.ts` walks every file reachable from the
SDK entry points and fails on Node module imports, `Buffer`, `NodeJS.*`, `EventEmitter` and Node
stream classes.

**Wasm execution.** The functions of the WIT are asynchronous, so the calls of one component run side
by side and each waits for the host on its own (amendment below). The loader in Node (ADR-0037)
converts `bigint`, enum and tag names, `json` text and `undefined` options with the generated tables.

## Amendment 2026-12-24: asynchronous functions

Until then the WIT had synchronous functions, and the loader in Node suspended the component while a
host call was pending. A component did one thing at a time, and a provider hung on a read larger than
the link's buffers and on an archive inside an archive (ADR-0042 "Asynchronous calls"). Now:

- **Every guest function is `async func`**, also `events.deliver`, which answers nothing: its body may
  wait like any other. **A host function is `async func` exactly when it has a result.** One without
  (`log.write`, `job.progress`, `bytes.cancel`, `bytes.abort`) has nothing to wait for. `wit-codegen`
  refuses anything else with the file and line.
- **Nothing changes for JavaScript plugins, the SDK and the wire.** The generated TypeScript answered
  with promises before; `pnpm gen:plugin-runtime` and `pnpm gen:rust-contracts` write the same bytes.
- **The plugin host in Node needed no change**: jco runs asynchronous components. Its process tests pass
  with the test plugin built from the new WIT, and a provider that hung on both cases now passes them
  there too (tried until the Node core went, ADR-0043).
- **What changes is how a component behaves.** Its calls overlap wherever they wait, as those of a
  JavaScript plugin always did. A component that reads a value, waits and writes it back must expect
  another call in between; the test plugin's run counter had to be changed for that reason.
- **The package version stays 0.5.0.** It is the SDK's version (tested), so a new one would stop every
  plugin with `"sdk": "^0.5.0"`, of which the JavaScript ones are not concerned at all. No component
  outside this repository exists. By the rule above ("within a package version nothing changes
  shape") this is an exception, possible only before the first release. A component built before still
  runs in Node, because it carries its own types; the trial's host in wasmtime refuses it.

## Amendment 2026-12-25: version 0.6.0

The SDK gets `page.onContext` (ADR-0038), so it is 0.6.0, and the package with it, as the two are one
version (tested). No function of the WIT changed. fdash still implements 0.5.0 (`PLUGIN_SDK_VERSIONS`),
so a plugin with `"sdk": "^0.5.0"` still loads. A component must be built again, because the names of
its interfaces carry the version; none exists outside this repository.

## Amendment 2026-12-25: the version of the plugin API

The version of this package is the version of the plugin API and no longer that of an SDK (ADR-0020, amendment of the
same day). The constant is `PLUGIN_API_VERSION` everywhere. A host serves its own line only: a component of an older
patch version is linked under the names it carries, one of another line is refused.

## Amendment 2026-12-25: no interface that fdash does not use

The guest interfaces `events` (`deliver`) and `settings-validation` (`validate`) are gone (owner, 2026-12-25): fdash never
called them. Settings are checked against the schema in the manifest alone, and a plugin that needs the current ones
reads them with `settings.get`. The guest interfaces are now `lifecycle`, `commands`, `columns`, `tasks`, `vfs`, `operations`
and `renditions`. The version stays 0.6.0, as nothing is released; components are built again. A function that fdash
really calls can be added later as an addition (ADR-0020).

The body of an HTTP request is a text (`option<string>`) instead of a variant with a stream, which fdash always refused
(owner, 2026-12-25). A streamed body can come later as a function of its own beside `fetch` that takes the request and a
`stream-id`: an addition, which no existing plugin notices.

## Alternatives considered

- zod as the source with WIT generated (the spike prototype): works today and keeps "zod at
  boundaries" unchanged, but WIT is the definition a Rust or other guest compiles against and the
  owner chose it as the source; the zod-first direction remains the fallback.
- `jco types` for the TypeScript side: gives the in-process JavaScript shape of a component (`bigint`
  for `u64`, kebab-case enum values, results as thrown `ComponentError`), which is not what the JSON
  wire carries, and would add jco to the build. The own generator emits the wire shape, the same
  types the zod schemas infer.
- Reading the WIT through `wasm-tools component wit --json` in the build: exact, but needs Rust or a
  heavy npm package in CI; kept as the local cross-check instead.
- Fine-grained resources and handles (`resource mount { list, stat, read }`): natural in WIT, but
  every method becomes a round trip through the canonical ABI and the spike measured typed records
  three times slower than one coarse call; mounts and streams are ids instead.
- WASI preview 3 `stream<u8>` (and, until the amendment above, `async func`): the future native form of streams and waiting, not
  yet supported by the pinned toolchains; the `bytes` interface and JSPI can be replaced by them in a
  later package version.
- One generic `handle(message) -> messages` export: trivially stable, but gives up typed bindings
  for plugin authors in every language.

## Consequences

- One hand-written definition; TypeScript, zod, JSON Schema and Rust bindings follow from it. A WIT
  change needs `pnpm gen:plugin-runtime`; forgetting it fails `pnpm check`. Local Rust checks are
  manual (`tooling/wit-rust-guest/build.sh`).
- The generator is a small piece of tooling to maintain; constructs outside the conventions need a
  generator change and an update of this ADR first.
- The earlier drafts `contracts/src/plugins/runtime.ts` (interfaces with `AsyncIterable` and string
  paths) and the JSON-RPC envelope in `rpc.ts` are superseded and are removed once the plugin host
  (M5, layer 1) uses the generated interface; `handshake.ts` keeps `PLUGIN_CAPABILITIES` and
  `missingCapabilities`, while `hello` and `helloReply` move to `lifecycle.hello`.
- Plugin paths are the flat WIT `vfs-path` (a chain of mount steps instead of nested mounts);
  `runtime-paths.ts` converts both ways losslessly.
- A host keeps every supported package version's interfaces when the API evolves; the SDK stays
  `0.x` and `experimental` until fdash v1 (ADR-0020).

Note 2026-12-24: "CI has no Rust" in "Parser" is no longer true: CI builds the Rust core. It still has neither the target
`wasm32-unknown-unknown` nor `wasm-tools`, so the cross-check stays local, and the decision for an own parser stands for
its other two reasons.
