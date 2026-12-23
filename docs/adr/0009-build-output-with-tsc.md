# ADR-0009: Compile Node packages with tsc instead of tsup

- **Status:** Accepted (owner delegation, 2026-12-20)
- **Date:** 2026-12-19

## Context

Brief section 3 lists tsup for packages, workers and plugins. The repository already runs `tsc -b`
over project references for type checking (`pnpm check`), and Node 26 runs TypeScript source directly
in development (type stripping with `--conditions=@fdash-app/source`).

## Decision (proposed, implemented conservatively)

Packages and Node apps emit `dist/` with `tsc -b` (ES modules, declarations, source maps; relative
`.ts` imports rewritten by `rewriteRelativeImportExtensions`). The web app is built by Vite. Plugins
(M5) are bundled separately when the plugin packaging format is designed.

## Alternatives considered

- tsup (brief): a second compiler configuration next to `tsc -b`; bundling brings no benefit for Node
  code loaded from `node_modules` in a container. I could not verify tsup's current maintenance status.
- tsdown or esbuild directly: same trade-off.

## Consequences

- One compiler, one configuration, declarations for free. `dist` also contains compiled test files,
  which are unused at runtime.
- Easy to reverse: adding tsup changes only package build scripts.

## Amendment (2026-12-23): what ships is bundled

`tsc -b` stays the one compiler; its `dist/` is what development and the tests run. Staging the
Docker image and the desktop app now bundles that output into one unminified ES module per process
(`tooling/docker/bundle-runtime.mjs`, docs/architecture.md "Runtime bundles") instead of shipping a
production `node_modules` tree.

- **Why.** The owner asked for it for the desktop app (docs/progress/HANDOFF.md): thousands of files
  and pnpm's links made the Windows install over 1 GB. For the image, "bundling brings no benefit
  for Node code in a container" did not hold when measured (docs/progress/m6-performance.md "Runtime
  bundles"): the core is healthy sooner (under half the time on Windows, a quarter to a half less on
  Linux), uses about a fifth less memory, and one path serves both.
- **Bundler.** Rolldown, which Vite already installs, at the version Vite pins.
- **Cost.** The shipped file is not byte for byte the tested one, and a package that looks up its own
  files at run time breaks in a bundle. The staging fails on an import that does not resolve and on a
  package without a licence text; a process test, the image checks and the packaged desktop test run
  the bundles.
- **To reverse.** Restore the production install and the copy of `node_modules` in the staging.
