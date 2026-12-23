# Building, packaging and testing plugins (M5, layer 7)

Part of the [architecture overview](../architecture.md).

ADR-0035. Every plugin, built-in or external, is built with Vite: a library build of
`src/server.ts` into one ES module `dist/server.js` with the SDK inlined, and an app build of
`ui/` into `dist/ui/` (relative URLs, no module preload) for pages. An external plugin is packed
into `<id>-<version>.fdash-plugin` (a zip with one folder `<id>/`: `manifest.json`, `dist/`,
`icons/`, `assets/`, `README.md`, `LICENSE`) by the template's `scripts/package-plugin.mjs` and
installed through the staging of the plugins page; built-in plugins ship as folders in the image.

- **Published packages.** `@fdash-app/plugin-sdk` and `@fdash-app/contracts` are publishable at one
  version (the SDK's, 0.5.0): `files` holds `dist` and `src` without tests, `publishConfig`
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
  harness, the two Vite builds and the packaging script. `plugin-template.process.test.ts` packs
  the SDK and contracts, installs them offline into a copy of the template outside the workspace,
  type-checks, tests, builds and packs it, then stages, confirms and applies the package with
  `FsPluginPackageManager` and runs its command in a real plugin host.
- **Guide.** `docs/plugins.md` (brief 15.5); `tooling/architecture/src/plugin-guide.test.ts` keeps
  its manifest reference equal to the manifest's JSON Schema (every field, the required flag), its
  capability table equal to `PLUGIN_CAPABILITIES` and its SDK line list equal to
  `PLUGIN_SDK_VERSIONS`.
