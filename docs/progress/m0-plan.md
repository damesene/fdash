# M0 plan: foundation

Status: done. Step 1, step 2 (reviews a to p) and step 4 complete; tagged `m0-done`.

M0 is split in two by the owner's instructions:

- **Step 1 (architecture foundation)**: everything the rest stands on. Ends with an architecture
  review (step 2) and a stop for the owner (step 3).
- **Step 4 (rest of M0)**: whatever is left of M0 after the owner says "continue".

## Acceptance criteria (brief section 16)

- [x] `pnpm check` is green.
- [x] The violation fixtures make the architecture check fail (one test case per forbidden category).
- [x] `docker build` succeeds.
- [x] `GET /api/v1/health` returns OK (from the built image).

## Step 1 work items

| #   | Item                                                                                                                                                                                                                          | Status |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| 1   | Monorepo (pnpm, Turborepo), shared tooling (tsconfig, Biome, ESLint type-aware, dependency-cruiser, Knip, Vitest), `pnpm check`, CI, every package of section 4 with `src/index.ts`                                           | done   |
| 1a  | dependency-cruiser rules mirroring table 4.1 plus deep-import and browser-I/O rules; generated violation fixtures, one per forbidden category, plus a positive control                                                        | done   |
| 2   | Domain: `Result`, `DomainError`, ids, `EntryName`, `VfsPath`, `Root`, `Entry`, `Operation`, `Plan`, `PlanBuilder`, `PlanValidator`, `Job` state machine, `JobStep`, identity; property tests for path parsing and transitions | done   |
| 3   | All ports of section 6.1 (plus `WorkerPool`, ADR-0007) with full TSDoc; in-memory fakes for the ports needed up to M3                                                                                                         | done   |
| 4   | zod contracts for M1 to M3 boundaries (HTTP, WebSocket, worker IPC, `fdash.yaml`); plugin manifest and RPC as M5 drafts                                                                                                       | done   |
| 5   | `apps/server`: core bootstrap separated from Fastify transport; `web-core` skeleton (workspace model, `CoreClient` port, command registry)                                                                                    | done   |
| 6   | Probes with tests and ADR entries: worker spawn through `ProcessLauncher` (IPC, group kill, exit on parent disconnect); `node:sqlite` (WAL, transactions, bulk step writes); Node permission model                            | done   |
| 7   | Thin slice through all layers: web UI → `CoreClient` → HTTP → `ListRoots` → `RootRegistry` → adapter                                                                                                                          | done   |
| 8   | ADR-0001 to ADR-0007, `docs/architecture.md`, `AGENTS.md`, `CLAUDE.md`                                                                                                                                                        | done   |
| 9   | Dockerfile skeleton, `docker build`, health check                                                                                                                                                                             | done   |

## Key technical choices (details in ADR-0001)

- Node 26 LTS (`node:sqlite` and `crypto.randomUUIDv7` built in, permission model with `--allow-net`).
- TypeScript 6.0: typescript-eslint does not support TypeScript 7 yet (peer range `<6.1`).
- Packages are compiled with `tsc -b` (project references). Each package exports `src/index.ts`
  under a custom `@fdash-app/source` condition for Vitest and Vite, and `dist/` for Node.
- `erasableSyntaxOnly` and `verbatimModuleSyntax`, so source files also run under Node type stripping.
- Hand-written SQL on `node:sqlite`: stable Drizzle has no `node:sqlite` driver.

## Risks

| Risk                                                                         | Mitigation                                                                            |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| pnpm 12 and TypeScript 6 defaults differ from what I know                    | Verify each config against the installed tool; record surprises in the decisions log. |
| Process-group kill and disconnect behaviour differ between environments      | Probe tests with real processes, run repeatedly.                                      |
| `pnpm check` gets slow (type-aware ESLint, Knip)                             | Measure after setup; Turborepo cache; keep the target under 2 minutes.                |
| Docker build needs pnpm without corepack (Node 25+ no longer ships corepack) | Install the pinned pnpm with npm in the build stage.                                  |

## How acceptance is verified

- `pnpm check` locally and in CI.
- Architecture tests generate a violating file for every forbidden category and assert that the
  checker reports the expected rule; a positive control asserts allowed imports pass.
- `docker build -t fdash:dev .`, then `docker run` and `curl /api/v1/health`, both locally and in CI.

## Review findings carried over to later milestones

From `architecture-review.md`; each milestone plan picks up its items and its review checks them.

| Finding                                                    | What                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Milestone                                      |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| F-07                                                       | `completedSteps` sent as one array; page it for resumes of millions of steps                                                                                                                                                                                                                                                                                                                                                                          | M3                                             |
| F-10                                                       | Supervisor-side validation of worker messages, including protocol version mismatch                                                                                                                                                                                                                                                                                                                                                                    | M3                                             |
| F-16, F-26                                                 | Feature hooks and `features/` folder in the web app; workspace model aligned with brief 11.2 (tab ids, history, sort, view mode)                                                                                                                                                                                                                                                                                                                      | M2                                             |
| F-19                                                       | Streaming routes (`content`, `upload`) in `RouteContract`                                                                                                                                                                                                                                                                                                                                                                                             | M1                                             |
| F-21                                                       | DTO fields without a port source (plan expiry, pending question, job task)                                                                                                                                                                                                                                                                                                                                                                            | M1, M3                                         |
| F-23                                                       | Remote provider failures: `IO_ERROR` with `details.reason` (decided, TSDoc in `DomainError`)                                                                                                                                                                                                                                                                                                                                                          | done                                           |
| F-27                                                       | Desktop-only plugin command: `Platform` port in web-core and a platform action                                                                                                                                                                                                                                                                                                                                                                        | M5                                             |
| F-29 to F-35, F-37, F-40                                   | Remaining nits                                                                                                                                                                                                                                                                                                                                                                                                                                        | with their features                            |
| G15, G41 to G44, recheck findings                          | Names never as lone surrogates in JSON or SQLite; canonical text form; strict query decoding; one wire form per name; segment-typed rename and mkdir names                                                                                                                                                                                                                                                                                            | done (M0 review fixes, query decoding with M1) |
| G34, G36, G40, G46                                         | Tolerant client parsing of additions; start id in hello and welcome; no SPA fallback for missing chunks; sort, search and display rules for escaped names                                                                                                                                                                                                                                                                                             | M2                                             |
| G16, G18, G19, G23, G24, G30 (limit), G35, G37 to G39, G45 | Step ref format version stored with each job (unknown format makes the job not resumable) and described in the worker contract; a test that every stored and wire sample is well-formed UTF-8; binary framing spec; stale comments; incompatible worker error; per-owner event delivery; mount roots in `mounts.closed`; source-count limit test; stored cleanup data; `notResumable` on the wire; idempotency across restart; `invalidName` question | M3                                             |
| G17, G20 to G22, G25 to G27                                | Worker capabilities and sandbox launch; structured paths in the plugin runtime API; created directories reported as made; plugin versions on operations and mounts; per-user column cache; task reads checked against the owner; capability URLs without cookies                                                                                                                                                                                      | M5                                             |
| G28, G29, G30 (selection shape), G31 to G33                | Batch access checks; symlink rule wording; selection over incomplete listings; server-side sort and snapshots; incremental change events; totals and archive paging                                                                                                                                                                                                                                                                                   | multi-user and paging backlog                  |

## Archive plugin and iframe UI readiness (owner decision 2026-12-19), carried to M5

| Item                                                                                                                                                | Milestone                                                         |
| --------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| Plugin host adapter for `PluginVfsProviderFactory` (`vfs.*` host methods, `source.read` server method)                                              | M5                                                                |
| Worker loading plugin provider and operation code with single-file and input-only permissions; `partialFile` cleanup                                | M5 (worker side of plan jobs in M3 keeps the provider union open) |
| Use cases `GetRoot`, `ListMountProviders`, `OpenMount`, `ReportClientMounts`, `SweepMounts` on `RootResolver`; config key for the idle grace period | M1 (read use cases use `RootResolver`), M5 (mount use cases)      |
| SDK contract test with a fake archive plugin: browse, copy out, pack, unpack                                                                        | M5                                                                |
| Iframe host in the web app, `@fdash-app/plugin-sdk/web` runtime, theme variables, key forwarding, focus hand-over                                   | M5                                                                |
