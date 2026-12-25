# ADR-0035: Publishing the plugin SDK, and how plugins are built and packaged

- **Status:** Accepted (decided under owner delegation, 2026-12-22)
- **Date:** 2026-12-22

## Context

Brief 8.2 says plugins are built separately from fdash against a published `@fdash-app/plugin-sdk`
and installed as a `.fdash-plugin` zip; m5-plan item 22 asks for the SDK as a publishable
package with a local test harness, a plugin template and a decision on plugin bundling, which
OQ-2 (ADR-0009) left to M5. Three facts shape the answer:

- The SDK's public types and its `web` entry's runtime validation come from `@fdash-app/contracts`
  (brief 8.5: "the SDK exposes only types from contracts"; the frame protocol is zod schemas).
  `contracts` depends on zod. Both are Apache-2.0 (ADR-0030).
- In the repository every package exports its sources under the `@fdash-app/source` condition; a
  published package has no `src` to resolve through it.
- The built-in plugins already bundle with Vite (Rolldown): a library build of `src/server.ts`
  into one ES module with the SDK inlined, and an app build of `ui/index.html` into `dist/ui/`.

## Decision

1. **Two published packages, one version.** `@fdash-app/plugin-sdk` and `@fdash-app/contracts` are
   publishable (no `private`), always at the same version, the SDK's (`PLUGIN_API_VERSION`, equal
   to the WIT package version, ADR-0023): 0.4.0 now. The SDK depends on the exact contracts
   version (`workspace:*`, which `pnpm pack` turns into `0.4.0`). Plugin authors depend on the SDK
   only; contracts is published as its dependency, not as an API.
2. **What is published.** `dist` (JavaScript and declarations from `tsc -b`, ADR-0009) and `src`
   (for the source maps), without tests, test helpers and build info (`files`). `publishConfig`
   replaces `exports` with the same entries minus `@fdash-app/source`. `prepack` runs `tsc -b`, so a
   pack always contains a current build; publish from a clean checkout, because `tsc -b` does not
   remove outputs of deleted files.
3. **Entries.** `server` (`definePlugin`, `actions`, runtime types), `web` (`connect` for pages)
   and `testing` (`createPluginHarness`, the local test harness), like `application/testing`.
   Every entry stays free of Node and DOM types (`plugin-sdk-neutral.test.ts`).
4. **Bundling: Vite for every plugin.** Server code: a Vite library build of `src/server.ts` into
   `dist/server.js`, one ES module with the SDK bundled in (manifest `entry.server`). Pages: a
   Vite app build of `ui/` into `dist/ui/` with relative URLs and no module preload (manifest
   `page`). A plugin with one build keeps it in `vite.config.ts`; one with both (the template)
   adds `vite.ui.config.ts` for its pages, and its `build` script runs them one after the other.
   Built-in plugins and the template use these two shapes; built-ins add the repository's
   `@fdash-app/source` condition, and the PDF viewer its pdf.js asset layout.
5. **Packaging.** The template's `scripts/package-plugin.mjs` (Node built-ins only, no
   dependency) writes `<id>-<version>.fdash-plugin`: a zip with one folder `<id>/` holding
   `manifest.json`, `dist/`, and `icons/`, `assets/`, `README.md`, `LICENSE` when present, after
   checking that every file the manifest names is in it. Built-in plugins ship as folders in the
   image (brief 8.3) and are not packed.
6. **The template is a workspace project** (`templates/plugin`, Apache-2.0) depending on the SDK
   with `workspace:^`, so `pnpm check` lints and tests it; an author who copies it out sets the
   SDK version range. `plugin-template.process.test.ts` packs both packages, installs them from
   the tarballs into a copy of the template outside the workspace (offline), type-checks, runs
   the template's contract test, builds, packs the plugin and installs the package through fdash's
   staging into a real plugin host.

## Alternatives considered

- **Bundle contracts into the SDK** (one published package): the JavaScript bundles easily, but
  the declarations would need a declaration bundler (API Extractor, rollup-plugin-dts) that
  inlines types derived from zod schemas, which still need zod's types; one more build tool and a
  fragile step, for the benefit of one package name fewer.
- **A build CLI in the SDK** (`fdash-plugin build`, `fdash-plugin pack`): convenient, but puts
  Node and Vite into a package that is otherwise runtime-neutral, and couples the SDK's version to
  build tooling. The template's script is small and owned by the author; a CLI can be added later
  as its own package.
- **esbuild or tsup for plugins:** Vite is already in the repository (web app, built-in plugins)
  and builds both server bundles and pages; a second bundler brings nothing.

## Consequences

- Publishing is `pnpm publish` of `packages/contracts` and `packages/plugin-sdk` (in that order,
  same version) by the owner; nothing is published by the build. Before publishing: the npm
  scope `@fdash-app` belongs to the owner (npm organisation created 2026-12-22; `@fdash` is taken).
- Contracts changes that are not plugin related still change the published contracts package;
  the SDK's version (not the contracts' content) is what plugins declare in `sdk`.
- **Changed 2026-12-25 (owner):** a package is `<id>-<version>.fdplug` instead of `.fdash-plugin`, the same zip. fdash goes by
  the content, not the name.
- **Changed 2026-12-25:** the packages no longer share the version of the plugin API, and plugins declare `api`, a range of
  API versions (ADR-0020, amendment). The package script checks the manifest with `manifestProblem` of the SDK, so it
  uses the SDK beside Node's own modules.
- Brief section 4 names the SDK's entry points `server` and `web`; with this ADR it gains
  `testing` (STATUS "To confirm afterwards").
- The Docker build copies `templates/plugin/package.json` so the frozen workspace install finds
  every project.

## Amendment: the page shell and the page build in the SDK (2026-12-23, m6 item 18, A1 and A2)

The three built-in viewers and the template had copied their page shell (base styles, header,
start, file URL renewal) and their page build, and the copies diverged. The SDK now holds them:

- `page/fdash-page.css` (export `./page/fdash-page.css`), the base styles beside `fdash-theme.js`.
- `@fdash-app/plugin-sdk/vite` (`vite/index.js` with `vite/index.d.ts`, plain JavaScript so a
  config loads it without building the SDK): `pageViteConfig(extra)` is decision 4's page build,
  `extra` merged with Vite's `mergeConfig`. It is build-time code for Node with `vite` as an
  optional peer dependency, apart from the runtime entries (`server`, `web`, `testing`), which
  stay free of Node types. Unlike the rejected build CLI it adds no command and no bundler: a
  plugin still owns its Vite configuration and its build script.
- In the `web` entry: `fileAccess` (one rule for renewing a content URL), `viewerChrome`,
  `openViewer`, `pageElement` and `contentRangeTotal`.

These are additions, so the SDK stays 0.5.0 (unpublished; as for `frame.v2` and the rendition
fields). A plugin's version lives in its manifest only: `package.json` of the built-in plugins
and the template has none (`tooling/architecture/src/plugin-pages.test.ts`).
