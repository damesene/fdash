# Plugin runtime interface (M5)

Part of the [architecture overview](../architecture.md).

What plugin server code calls and implements is defined once in WIT, `packages/contracts/wit`
(package `fdash:plugin@0.6.0`, ADR-0023; its version is that of the plugin API, `PLUGIN_API_VERSION`): shared types (`types`), host interfaces a plugin imports
(`log`, `kv`, `settings`, `source`, `files`, `outputs`, `job`, `http`, and `bytes`, which is local
to the plugin process), guest interfaces it exports (`lifecycle`, required; `events`, `commands`,
`columns`, `settings-validation`, `tasks`, `vfs`, `operations`), and the worlds `base` and
`plugin`. `tooling/wit-codegen` (Node only, a parser for the WIT subset the conventions allow)
generates and commits `packages/contracts/src/generated/` (TypeScript types and interfaces, zod
schemas of the JSON form, the JSON-RPC method tables `HOST_METHODS` and `GUEST_METHODS`) and
`packages/plugin-sdk/src/generated/`; `@fdash-app/contracts` exports them as the namespace
`pluginRuntime`. `pnpm gen:plugin-runtime` regenerates; a test in `pnpm check` fails when the
committed files are stale. On a process link the messages are JSON-RPC 2.0
(`plugins/runtime-envelope.ts`) with `$/cancel` and `$/stream`; bytes go on binary streams named by
id (ADR-0014). `plugins/runtime-paths.ts` converts between the core wire path and the flat WIT
path. Its shape, with the manifest and the messages of pages, is kept in `packages/contracts/api/plugin/`, a folder for each
supported line, and a change of it needs a new version (ADR-0048, [testing](../testing.md#fingerprints-of-the-apis)).
JavaScript plugins implement `PluginGuestExports` and get `PluginHostImports`; a Rust plugin
builds from the same WIT (`tooling/wit-rust-guest`, local only). The SDK exposes no Node types
(`tooling/architecture/src/plugin-sdk-neutral.test.ts`).
