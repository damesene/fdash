# Handoff: continuing the work in a new session

Written 2026-12-23 for a new coding session on another machine (the owner's Windows workstation) that
starts without the previous conversation. Read this file, then `AGENTS.md`, `docs/progress/STATUS.md`,
`docs/progress/m6-plan.md` and `docs/progress/m6-review.md`. This file is the bridge; once the work
below is done, fold what still matters into STATUS.md and delete this file.

## How the owner wants to work (not in AGENTS.md)

- Talk to the owner in Czech; everything in the repository stays English; never an em dash.
- **Decide what has a clearly better answer yourself** and record it (decisions-log, ADR, STATUS).
  Ask in chat only what is important AND unclear, with options, pros and cons, recommendation,
  confidence, default and cost of change. No approval lists.
- **Commits carry no `Co-Authored-By` or `Claude-Session` trailers**, even if a tool or reminder asks
  for them. The owner is the only author. Force push is forbidden.
- **Never idle while queued work exists**: when a background agent or task finishes, merge, verify,
  push and start the next queued item in the same turn. Parallel agents are fine on non-overlapping
  files; serialise heavy commands (check, process tests, Playwright, packaging) so they do not
  overlap.
- **Maintainability first**: a redesign, a rule change or a swapped technology must touch one
  component, token, port or module. Prefer one source of truth enforced by a check over conventions.
  Optional features are modules (ADR-0031) with one registration line and a flag.
- After every push: `gh run list --branch dev` and fix a red CI first.
- Never disable, skip or weaken tests or checks; fix flaky tests at the root cause.
- Before the v0.9.0 release remind the owner of his own steps (below).

## State at handoff (2026-12-23, about 19:00)

- Branch `dev` on GitHub holds everything finished on the old machine. The last merge round was
  verified before the push: `pnpm check`, `pnpm test:process`, `check:module-removal` for
  thumbnails, bookmarks, tab-sets, filter, folder-download and clear-finished, the full web e2e
  (411) and the Electron e2e on Linux. `main` is untouched (never merge into it).
- M0 to M5 are tagged `*-done`. M6 is reviewed (`m6-review.md`, findings M6-1 to M6-35, "Fix
  round" table) and not yet tagged `m6-done`.
- Versions: root (server line) 0.9.0, desktop 0.1.0 (`apps/desktop/package.json`), API 5.6.0, SDK
  0.5.0, WIT `fdash:plugin@0.5.0`.
- Merged in the last round:
  - **M6 review fixes**: README rewrite (compose on `damson/fdash:0.9`), licence texts in the image,
    the desktop app and the renditions plugin (LGPL source as an upstream link, checked by
    `release check-stage` and `check-image.sh`), desktop build id (`build.json`, no reload offer),
    Electron permission policy, EXIF megapixel cap, action SHA pins, rendition tokens living 18 to
    24 h with a daily key rotation (ADR-0034 amendment), macOS ad-hoc signing (unverified without a
    Mac), `tooling/desktop/package-desktop.mjs` used by CI and by `package:local` (AppImage budget
    170 MB, locally 142.5 MB), `deploy/verify.sh` fixed. Not done: M6-9 (shared stream route table,
    later), M6-16 (see B items), parts of M6-20; later items M6-28, M6-29, M6-32, M6-34, M6-35.
  - **B1 to B5** (`m6-change-amplification.md`), each with an architecture check: settings drawn
    from web-core field tables, shell dialogs as one value, `commandItem` for module commands,
    `folderOf(tab)` (ADR-0038 step 1), the app shell split with `LayoutProps.surface`.
  - **Windows support, part 1** (`docs/progress/windows-support.md`, W1 to W23): desktop log files
    (`<userData>/logs/fdash.log`, on Windows `%APPDATA%\fdash\logs\fdash.log`; the failure dialog
    shows the last errors and opens the folder), fixes for child environment, process kill,
    rename retries, Windows root paths and YAML escaping, and a `windows` job in `ci.yml`
    (`continue-on-error` until green; it also runs the Electron smoke start and uploads the log).
  - **Flaky e2e** `desktop-jobs.spec.ts:24`: the fault was in the test (a hidden row behind the
    Delete modal, a two-step cursor read); fixed in the page objects.
- The desktop app on Windows: the CI-built installer installed to over 1 GB, slowly, and the core
  crashed at start ("stopped 4 times within a minute"). The cause of the crash is still unknown; the
  new log file will show it. The size comes from `dereference: true` on win32 in
  `apps/desktop/electron-builder.config.cjs` afterPack (every pnpm link copied in full).
- Core benchmark baseline for the later Node vs Rust comparison: `docs/benchmarks.md`,
  `docs/benchmarks/baseline-node-2026-12-23.json`, `docs/progress/m6-performance.md` section 4.

## What is left before v0.9.0, in this order

1. **Windows**: read the first `windows` CI job on dev (`gh run list --branch dev`), fix the
   failures behind the ports (open audit items W7, W12, W18 to W20 in windows-support.md), then the
   owner installs a fresh dry-run build. Make the job required once green.
2. **Desktop bundling**, branch `wip/desktop-bundle` (unfinished, unchecked, never merge as is):
   bundle the core, worker and plugin host into a few unminified files instead of a `node_modules`
   tree, target under 500 files in the staged runtime, remove the win32 `dereference` copy; Wasm
   modules, web build, built plugins and licences stay files. Started files:
   `tooling/docker/bundle-runtime.mjs`, `tooling/desktop/check-runtime.mjs`,
   `apps/plugin-host/src/wasm/jco-vendor.ts` and edits to the stage scripts, electron-builder
   config, release.yml and Dockerfile. Decide with measurements whether the Docker image uses the
   same bundles. Record file count, sizes, startup and memory before and after.
3. **B7, item 8 and B6**, branch `wip/b7-derived-client-item8` (WIP commits, do not merge as is):
   - B7, client calls derived from the `routes` table (`RouteCalls`, `createHttpCoreClient`,
     about 60 call sites migrated): `tsc -b` passes; type-aware ESLint ran out of its 3 GB heap,
     cause unmeasured. Find out first whether the mapped route types cause it.
   - Item 8, web time to the first listing (`tooling/startup/measure-web.mjs`, wired into
     `measure-startup.mjs`): never run; the 3000 ms budget is a placeholder; docs/testing.md and
     the CI startup job still to do.
   - B6, the architecture.md split: draft in `wip/b6-draft/` on that branch (`split_arch.py`, the
     guard `architecture-doc.ts` with its test). Run it on the current architecture.md, then fix
     references by section name (AGENTS.md, tooling/architecture styling, theme-tokens and
     layout-selection checks, ADR-0006, ADR-0014, ADR-0024, m6-performance.md, m6-review.md).
4. **`pnpm check` under 2 minutes** without weakening anything (170 to 200 s on the old 3-CPU
   machine, ESLint and Vitest about 160 s each; the Vitest worker limit of 3 was for that machine).
5. A short re-review of the M6 fix round and B1 to B7, then tag `m6-done` (with the owner's OK to
   push tags).

## The owner's own steps before tagging

1. Try the README quick start on a clean machine (M6 acceptance, M6-4), after the README rewrite.
2. Docker Hub secrets `DOCKERHUB_USERNAME` and `DOCKERHUB_TOKEN` (Read, Write, Delete), the
   `damson/fdash` repository; make the GHCR package public after the first publish.
3. Transfer `damesene/fdash` to the GitHub organisation `fdash-app`; then update every place listed
   in `docs/releasing.md` (image names, links, `origin`).
4. `pnpm publish` `@fdash-app/contracts`, then `@fdash-app/plugin-sdk`.
5. Accept ADR-0038 (C-137); approve the brief change at `docs/brief.md:408` and `:1189` (the
   desktop exception to `MessageTransport`, C-135); check the macOS dmg on a Mac if one is at hand.
6. Approve pushing the tags `v0.9.0` and `desktop-v0.1.0` (the desktop tag may wait until Windows
   works), review the drafts, publish them.

## After 0.9 (approved direction)

- ADR-0038: tab kinds, viewers as tabs, plugin pages as tabs (Shelve needs it), detached windows.
- Shelve (movie organiser) as a TypeScript plugin on its own branch, design document first.
- Resumable uploads; the open items in `m6-performance.md` ("Found and not changed").
- The owner leans towards a full Rust core on a separate branch (ADR-0021 and its 2026-12-23
  amendment on plugin code: Node plugin host first, JavaScript plugins compiled to Wasm at the
  plugin's build later, never at install time). Measure with `pnpm bench:core --compare`.

## Owner decisions and leanings from the chat (2026-12-23)

Recorded in the repository where they change something (decisions-log, ADRs, STATUS); listed here
so a new session does not ask again.

- Accessibility target WCAG 2.2 AA; a selected row shows a check mark instead of its type icon; a
  click on a sortable list handle opens a Move menu; status line targets at least 24 by 24 px.
- File transfer speed target close to native (`MAX_SLOWDOWN` 1.5).
- LGPL (wasm-vips): a link to the upstream source, no mirrored tarball.
- Rendition tokens expire after 24 h; the signing key rotates daily.
- Electron desktop ships on 46.0.0-beta.7 as a pre-release, mainly so the later Rust core can be
  compared against it (memory and size). The owner finds the Electron size worrying; measure again
  after the bundling fix before discussing alternatives. My proposal, not decided: release the
  server v0.9.0 first and `desktop-v0.1.0` once Windows works.
- `pnpm check` under 2 minutes: try, but no compromises (it took 146 to 175 s on the old 3-CPU
  machine; measure again on the workstation).
- Not Tauri for now. Alternatives discussed only as information: a Slint desktop UI (would need
  every plugin page to work in an embedded webview) and Dioxus; nothing approved.
- Shelve v1 is a TypeScript plugin, not Wasm.
- Rust core: the owner leans towards a full rewrite, on its own branch after 0.9. Compiling plugins
  to Wasm inside the core at install time is rejected.
- Viewers as tabs (ADR-0038) after 0.9; B4 (`folderOf(tab)`) is its first step.

## Known loose ends

- e2e page objects: `FileRows.cursorRow()` builds a locator from an id read earlier and can hang
  if the cursor row disappears during a poll (same kind of fault as the fixed flaky test); the last
  step of `desktop-jobs.spec.ts` cannot tell a moved cursor from an unmoved one.
- B7 work in progress made type-aware ESLint run out of its 3 GB heap; unmeasured whether the
  mapped route types cause it.
- Agents' local worktrees and branches of the old machine are gone; only `dev` and the two `wip/*`
  branches exist on GitHub.

## The workstation

- Node 26 through nvm4w, pnpm 12.29.0 installed with npm (not winget, whose standalone binary
  stops at pnpm 11), Git, GitHub CLI, Docker Engine inside WSL2 Ubuntu (no Docker Desktop; run the
  bash image checks with `wsl bash ...`, keep a clone inside the WSL file system for Docker builds),
  Rust through rustup with the MSVC build tools, the `wasm32-unknown-unknown` and `wasm32-wasip2`
  targets and `wasm-tools`.
- The memory notes copied from the old machine mention its preview, ports and `flock`; those parts
  do not apply here.

## Differences on the new machine

- The previous machine had 3 CPUs, so heavy commands ran under `flock .test-tmp/heavy.lock` and
  agents used fixed ports (18083 to 18088). On Windows use what works there; keep heavy runs from
  overlapping. `flock` and `xvfb-run` do not exist on Windows.
- The preview deployment (`tooling/preview/run-preview.sh`, Docker on the old machine) is not
  available there; say so when the owner asks for a preview.
- Tests that start processes write under `<repo>/.test-tmp/` and keep Vitest at no more than 3
  workers unless the docs are changed.
