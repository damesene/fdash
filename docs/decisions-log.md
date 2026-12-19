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
