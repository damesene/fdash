# Building, packaging and testing plugins (M5, layer 7)

Part of the [architecture overview](../architecture.md).

ADR-0035. Every plugin, built-in or external, is built with Vite: a library build of
`src/server.ts` into one ES module `dist/server.js` with the SDK inlined, and an app build of
`ui/` into `dist/ui/` (relative URLs, no module preload) for pages. An external plugin is packed
into `<id>-<version>.fdash-plugin` (a zip with one folder `<id>/`: `manifest.json`, `dist/`,
`icons/`, `assets/`, `README.md`, `LICENSE`) by the template's `scripts/package-plugin.mjs` and
installed through the staging of the plugins page; built-in plugins ship as folders in the image.

- **Built-in plugins in Rust** (ADR-0042; `archive-zip`, `checksum` and `renditions`, all that have server code): the crates of the workspace `plugins/Cargo.toml` with
  the SDK `packages/fdash-plugin-sdk`, for `wasm32-unknown-unknown`. A plugin's `build` script calls
  `tooling/rust-plugins/build-plugins.mjs`, which builds the crate, makes it a component with a small program of ours
  (`tooling/rust-plugins/component`) and writes `dist/server.wasm`. It keeps a hash of the inputs and builds only after a
  change, so Turborepo does not cache it (`turbo.json` of the plugin). Every component and cargo's output is in
  `node_modules/.cache/fdash-plugins`; only one that its manifest names goes into `dist`. Paths of the machine that built
  it are replaced (`--remap-path-prefix`), so a component does not name its builder. The image builds them in a stage of its own, one component for every platform. Only
  what ships gets the licence texts, of the crates in `dist/licenses/rust-crates.md` and of anything else from the plugin's
  folder `licenses/`; `check-stage` refuses a tree without
  them for a plugin whose manifest says `runtime: "wasm"`, without the server code a manifest names, or with other
  server code beside it. Staging copies what belongs to a package, never sources.
- **Published packages.** `@fdash-app/plugin-sdk` and `@fdash-app/contracts` are publishable, each with a
  version of its own beside that of the plugin API (`PLUGIN_API_VERSION`, ADR-0020): `files` holds `dist` and `src` without tests, `publishConfig`
  drops the `@fdash-app/source` condition from `exports`, `prepack` runs `tsc -b`. Nothing in the
  build publishes.
- **Test harness.** `@fdash-app/plugin-sdk/testing` `createPluginHarness(plugin, options)` calls a
  plugin's guest exports as fdash does (handshake, commands, tasks, columns, settings validation,
  VFS mounts, operations) against an in-memory host: a fake file tree, kv by scope and caller,
  settings, `http` and `answer` handlers, streams in chunks, collected operation outputs. It logs
  every message both ways except `bytes.*`; given the manifest it validates it and enforces
  declared commands, `permissions.fs` and `permissions.network` (the worker's allowlist rule).
- **Template.** `templates/plugin` (Apache-2.0, a workspace project depending on the SDK with
  `workspace:^`): a command, a task returning a report, a viewer page, its contract test on the
  harness, the two Vite builds and the packaging script. The conformance case `plugin-package` packs
  the SDK and contracts, installs them offline into a copy of the template outside the workspace,
  type-checks, tests, builds and packs it, then installs the package in a running core and runs its command.
- **Guide.** `docs/plugins.md` (brief 15.5); `tooling/architecture/src/plugin-guide.test.ts` keeps
  its manifest reference equal to the manifest's JSON Schema (every field, the required flag), its
  capability table equal to `PLUGIN_CAPABILITIES` and its list of API versions equal to
  `PLUGIN_API_VERSIONS`.
