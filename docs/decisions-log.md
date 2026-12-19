# Decisions log

Small decisions not covered by the brief, one line each: `YYYY-MM-DD: decision. Reason.`
Significant decisions get an ADR in `adr/` instead.

- 2026-12-19: `CLAUDE.md` says "Read AGENTS.md" and also imports it with `@AGENTS.md`. Claude Code then loads the rules into every session automatically.
- 2026-12-19: Progress notes, milestone plans, reviews, `STATUS.md` and `open-questions.md` live in `docs/progress/`. Owner preference; the brief defines no such folder.
- 2026-12-19: Everything in the repository is written in English, including `docs/progress/`. Owner decision.
- 2026-12-19: Job scheduling policy (queue, lanes, limits, state transitions, persistence, events) lives in an application-layer `JobCoordinator` that implements `JobScheduler`; a new `WorkerPool` port, implemented in `adapters-node` over `ProcessLauncher`, only spawns, messages and kills workers. Owner decision (Q1 B); recorded as ADR-0007, brief update confirmed.
- 2026-12-19: File names are never Unicode-normalized and are compared exactly; names that are not valid UTF-8 are listed with an "unsupported" flag and operations on them return `UNSUPPORTED`. Owner decision (Q2 A). Keeps `VfsPath` and the wire format simple.
- 2026-12-19: `Origin` check as in the brief (against `server.publicUrl`, else `Host`), with a clear error and a startup warning when `publicUrl` is unset; `X-Forwarded-Host` is not trusted. Owner decision (Q3 A).
- 2026-12-19: Add `server.host` config key and a prominent startup warning when bound to a non-loopback address. Default `127.0.0.1`, env `FDASH_HOST`, the Docker image sets `0.0.0.0`. Owner decision (Q4 B); brief update confirmed.
- 2026-12-19: One initial commit on `main`, all further work on `dev`. Owner decision (Q5 A).
- 2026-12-19: End-to-end tests run in Chromium only, with a desktop profile and one Android phone profile (no iPhone profile). Owner decision (Q6); keeps the suite short and matches the platforms in use. Brief update confirmed, applied at the start of phase B.
- 2026-12-19: The UI ships in English only; strings still go through i18next with a single locale. Owner decision; cheap now, expensive to retrofit later. Brief update confirmed.
- 2026-12-19: Knip (unused files, exports, dependencies) is part of `pnpm check`. Owner decision; catches dead code that agents leave behind.
- 2026-12-19: JSON state file formats (`schemaVersion`, migrations) are owned by `adapters-node`; `contracts` holds the `fdash.yaml` schema and the HTTP shapes of settings and tab sets. Owner decision; storage format is an adapter detail and must not change with the API.
- 2026-12-19: Upload conflict modes are `fail`, `overwrite` and `rename` (`fail` returns 409 `CONFLICT`); the client asks before uploading. A server cannot ask mid-request, and `skip` would transfer bytes for nothing.
- 2026-12-19: Job resume skips completed steps by identity (`stepRef` = operation index + relative path), not by position; directory walks are still sorted for predictable progress. Resume stays correct when directory contents change between attempts.
- 2026-12-19: Biome formats and runs general lint rules (replaces Prettier and most of ESLint); ESLint stays only with a small set of type-aware typescript-eslint rules (`no-floating-promises`, `no-misused-promises`, `switch-exhaustiveness-check` and similar). Owner decision; fast checks during implementation without losing type-aware safety. Deviates from brief 15.1: brief sections 3 and 15.1 updated and recorded in ADR-0001 at the start of phase B.
- 2026-12-19: TypeScript 6.0.3 instead of 7.x. typescript-eslint 8.76 supports `<6.1`; recorded in ADR-0001.
- 2026-12-19: Pure layers get a structural `CancellationSignal` port instead of `AbortSignal`. `AbortSignal` is a host API, unavailable under `lib: es2024` without host types.
- 2026-12-19: `VfsProvider.list` returns `DirectoryListing` (entries plus unsupported entries); `Entry.mtimeMs` is a number. Unsupported names must be reported, not dropped (Q2 A); numbers serialise without a Date mapping.
- 2026-12-19: WebSocket messages use a flat discriminated union on `type`. One `switch` on both sides, no envelope nesting.
- 2026-12-19: `fdash.yaml` key `plans.maxWriteFileKilobytes` (default 1024) limits inline `writeFile` content. The brief gives the limit but no key; the core receives it in bytes.
- 2026-12-19: Ids from `crypto.randomUUIDv7` (millisecond ordering), no uuid package. Built into Node 26; the `IdGenerator` port documents millisecond resolution.
- 2026-12-19: dependency-cruiser config named `dependency-cruiser.config.mjs`. Biome's config-file override matches `*.config.mjs`; dotfiles did not match.
- 2026-12-19: Test scratch files go to `.test-tmp/` in the repository; Vitest runs at most 3 workers. The dev machine's `/tmp` is memory-backed and RAM is 10 GB (owner's note).
- 2026-12-19: `ForkProcessLauncher` passes an explicit environment to children (nothing inherited). Children must not see secrets from the server's environment.
- 2026-12-19: The plugin host entry sends nothing until M5. Any message would be a wire format outside `@fdash/contracts`.
- 2026-12-19: Workspace dependencies are declared only when imported (Knip enforces it). Unused declarations hide the real dependency graph.
- 2026-12-19: Docker build stage normalises file modes (`chmod -R u=rwX,go=rX`). The build context had mode 770, unreadable for the runtime user `node`.
- 2026-12-19: Docker base `node:26-slim` follows the latest 26.x patch. Security patches without editing the Dockerfile; the dev machine runs 26.15.0.
- 2026-12-19: Plugin install, upgrade and removal take effect only after a controlled restart (staging into a pending area, applied at startup); enable and disable stay immediate; restart modes "now" (running jobs become interrupted) and "after jobs finish" (cancellable, no new jobs start); restart is exit code 75 behind the `ApplicationLifecycle` port, relying on `restart: unless-stopped`. Owner decision; brief 8.4, 9, 11.11, 13, 15.2 and 16 updated; ADR-0003 and ADR-0012.
- 2026-12-19: Plugin package management is behind `PluginPackageManager`, whose operations report `afterRestart` or `now`. Live installation can be added later by replacing the adapter only.
- 2026-12-19: Queued jobs held by a scheduled restart keep the domain status `queued`; the API marks them with `holdReason: "restart"`. No new job status for a transient condition.
- 2026-12-19: UI test selector rules: role and accessible name first, documented `data-testid` second, no CSS classes, DOM structure, XPath or non-accessible texts; `data-testid` registry in `docs/testing.md` checked by a test; end-to-end specs use only page objects in `e2e/pages/`; tests run in English. Owner decision; brief 15.2 and 15.3, AGENTS.md.
- 2026-12-19: Selector rules are enforced with `eslint-plugin-playwright` (`no-raw-locators`, `no-nth-methods`, `no-restricted-locators`) plus `no-restricted-syntax` (specs may not call selectors; component tests may not use text or DOM queries). Component tests use Testing Library on happy-dom and query by role directly: the component under test is their page object.
- 2026-12-19: The empty roots state got `role="status"` so tests and screen readers find it by role (accessibility fix instead of a `data-testid`).
- 2026-12-19: Error responses drop `os*` detail keys and redact configured OS root paths as a safety net behind the rule that adapters never put OS paths into error details (review F-18).
- 2026-12-19: `node:sqlite` may be imported only by `adapters-node` and `apps/server` (dependency-cruiser rule `single-writer-sqlite`).
- 2026-12-19: `PluginHostPool` addresses plugins, not processes (`activate`, `call`, `release`), so a shared host stays an adapter decision; `PluginPackageManager.changeEffect` is known before a change (recheck N-01, N-02).
