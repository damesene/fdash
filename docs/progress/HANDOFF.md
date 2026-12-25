# Handoff: continuing the work in a new session

**Since then** the core was rewritten in Rust and the Node core left the repository
([ADR-0043](../adr/0043-the-core-is-written-in-rust.md)). What is said below about the Node core, its next work and macOS packages is history;
[STATUS.md](STATUS.md) has the current order.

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
  for them. The owner is the only author. Force push is forbidden (the squash of
  2026-12-23 was a one-time exception).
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

## State (2026-12-23, evening)

- `dev` was squashed into one commit per milestone, M0 to M6, and force-pushed once with the owner's
  approval; the milestone tags are gone and the old history is on `backup/dev-before-squash`
  (STATUS.md "History before the squash"). `main` is untouched (never merge into it).
- M0 to M5 are done. M6 is reviewed (`m6-review.md`, findings M6-1 to M6-35, "Fix round" table) and
  not closed yet.
- Versions: root (server line) 0.9.0, desktop 0.1.0 (`apps/desktop/package.json`), API 5.6.0, SDK
  0.6.0, WIT `fdash:plugin@0.6.0`.
- Done since the M6 review:
  - **M6 review fixes** and **B1 to B7** with the web start measurement (`m6-review.md`,
    `m6-change-amplification.md`). Not done: M6-9 (shared stream route table, later), parts of
    M6-20; later items M6-28, M6-29, M6-32, M6-34, M6-35. The web start took 518 ms (median) in its
    first CI run, budget 2500 ms.
  - **Windows support** (`windows-support.md`): the `windows` CI job is required; `pnpm check` and
    the web e2e suite pass on the Windows workstation.
  - **Bundled runtime** (C-140, ADR-0009 amendment, docs/architecture.md "Runtime bundles"): one file
    per process in the image and the desktop app. The Release dry run built the desktop app on
    Linux, macOS (EMFILE before) and Windows.
  - **`pnpm check` under 2 minutes**: 58 s on the workstation, 89 s in a Linux container there.
  - **Moves, copies and resumed jobs never lose a file** (C-142, docs/architecture/file-jobs.md).
- The desktop app on Windows: the first CI-built installer took over 1 GB and its core crashed at
  start (cause never found; the log file of `windows-support.md` would show it). The owner tried the
  bundled app on 2026-12-23: it works and is much smaller. It was installed with the
  installer (398 MB, 300 files of the core; seen on the workstation 2026-12-24).
- CI was green on the last push before the squash, which has the same content as the squashed `dev`:
  check the first run after the force-push too.
- Core benchmark baseline for the later Node vs Rust comparison: `docs/benchmarks.md`,
  `docs/benchmarks/baseline-node-2026-12-23.json`, `docs/progress/m6-performance.md` section 4. It
  predates the bundle and the C-142 fix; the performance work makes a new one.

## What is next

STATUS.md "Next work" has the order and the details: the performance work on the Node core on its own
branch with a new baseline (started), and the Rust core only after the owner says so. The repository
transfer to `fdash-app/fdash` and its address changes are done (2026-12-24).

The re-review of the M6 fixes and B1 to B5 is done (its findings were the C-142 work, itself reviewed
twice). Still open before v0.9.0: a short review of B6 and B7, which closes M6 in STATUS.md when it is
clean, and the owner's steps below.

## The owner's own steps before tagging

1. Try the README quick start on a clean machine (M6 acceptance, M6-4), after the README rewrite.
2. Docker Hub secrets `DOCKERHUB_USERNAME` and `DOCKERHUB_TOKEN` (Read, Write, Delete), the
   `damson/fdash` repository; make the GHCR package public after the first publish.
3. Done 2026-12-24: the repository is `fdash-app/fdash` and its addresses are updated. In every other
   clone run `git remote set-url origin https://github.com/fdash-app/fdash.git` and `git fetch`, then
   check out `origin/dev` afresh instead of a plain pull, because the history of `dev` was squashed
   (`docs/releasing.md` "Before the first release").
4. `pnpm publish` `@fdash-app/contracts`, then `@fdash-app/plugin-sdk`.
5. ADR-0038 is accepted and built (C-137). Approve the brief change at `docs/brief.md:408` and `:1189` (the
   desktop exception to `MessageTransport`, C-135); check the macOS dmg on a Mac if one is at hand.
6. Approve pushing the tags `v0.9.0` and `desktop-v0.1.0` (the desktop tag may wait until Windows
   works), review the drafts, publish them.

## After 0.9 (approved direction)

- ADR-0038 is in 0.9.0 (owner, 2026-12-25): viewers and plugin pages as tabs, detached windows. Left: live moves between
  windows, tearing off and attaching by drag (step 11 of `viewer-tabs-plan.md`, after the Electron spike).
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
  compared against it (memory and size). The owner finds the Electron size worrying; the sizes after
  bundling are in `m6-performance.md` "Runtime bundles", look at them before
  discussing alternatives. My proposal, not decided: release the server v0.9.0 first and
  `desktop-v0.1.0` once Windows works.
- `pnpm check` under 2 minutes: try, but no compromises (it took 146 to 175 s on the old 3-CPU
  machine and takes 58 s on the workstation).
- Not Tauri for now. Alternatives discussed only as information: a Slint desktop UI (would need
  every plugin page to work in an embedded webview) and Dioxus; nothing approved.
- Shelve v1 is a TypeScript plugin, not Wasm.
- Rust core: the owner leans towards a full rewrite, on its own branch after 0.9. Compiling plugins
  to Wasm inside the core at install time is rejected.
- Viewers as tabs (ADR-0038): in 0.9.0 (owner, 2026-12-25).

## Known loose ends

- e2e page objects: `FileRows.cursorRow()` builds a locator from an id read earlier and can hang
  if the cursor row disappears during a poll (same kind of fault as the fixed flaky test); the last
  step of `desktop-jobs.spec.ts` cannot tell a moved cursor from an unmoved one.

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
