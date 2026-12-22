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
