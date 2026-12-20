# M3 plan: background jobs

Status: in progress.

## Acceptance criteria (brief section 16)

- [x] The job isolation suite (crash, hang, cancel, restart, conflict) passes 10 times in a row with
      real processes (`apps/server/src/jobs/job-isolation.test.ts`, 10 of 10 on 2026-12-20).
- [x] Closing and reopening the browser shows the correct job state (`e2e/desktop-jobs.spec.ts`; the
      job flows passed 10 runs in a row on 2026-12-20).

## Work items

| #   | Item                                                                                                                                                                                                                                                                                    | Status  |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| 1   | `JobCoordinator` (application, ADR-0007): queue, fast lane, global and per-root limits, FIFO per lane, state transitions through the domain state machine, persistence through `JobRepository`, events, restart recovery (`running`, `cancelling`, `waitingInput` become `interrupted`) | done    |
| 2   | Use cases: prepare a plan (build, validate, I/O checks, `PlanStore`), submit (idempotent by plan id), list and get jobs, cancel, answer, resume, discard; access probes in `createUseCases`                                                                                             | done    |
| 3   | Adapters: `SqliteJobRepository` on `node:sqlite` (versioned JSON columns, step ref format version, unreadable interrupted jobs are `notResumable`), `MemoryPlanStore` with TTL and caps                                                                                                 | done    |
| 4   | `LocalVfsProvider` mutations: mkdir, rename, delete, partial-file writes, symlinks, times and modes, free space; symlink and POSIX permission probing of writable roots (from M1 item 3)                                                                                                | done    |
| 5   | `job-runtime`: scan phase, copy, move (same device rename, cross-device copy, verify, delete), delete, mkdir, rename, writeFile, conflict policies and questions, cancellation per chunk, heartbeat, throttled progress, batched steps, re-validation before each step, resume          | done    |
| 6   | `apps/worker` entry and the `WorkerPool` adapter: process groups, heartbeat timeout, cancel escalation (SIGTERM, SIGKILL), message validation (protocol errors), partial-file cleanup, orphan cleanup through `/proc/<pid>/cmdline`                                                     | done    |
| 7   | HTTP: plan and job routes, idempotency keys, streaming upload (F-19), rename                                                                                                                                                                                                            | done    |
| 8   | WebSocket: `hello`, `welcome` (with the server start id, G36), `resync`, the envelope with `seq`, job events per owner (G23), `settings.changed`, tolerant event parsing (G34 WebSocket part)                                                                                           | done    |
| 9   | Web: jobs drawer, F5 copy, F6 move, Shift+F6 rename, F7 new folder, F8 delete with confirmation, conflict dialog, upload, idempotency keys, resync after reconnect                                                                                                                      | done    |
| 10  | Isolation suite with real processes (crash, hang, cancel, restart, conflict), 10 runs in a row; Playwright flows for copy, move, delete, conflicts and job state after reopening the browser                                                                                            | done    |
| 11  | Review per `review-checklist.md`, fixes, tag `m3-done`, push, refresh the preview                                                                                                                                                                                                       | planned |

Plugin operations, mounted roots in jobs and the plugin sandbox process stay in M5: the worker side
keeps the provider union open (m0-plan, "Archive plugin and iframe UI readiness").

## Carried-over findings checked in M3

Each item is either fixed in the work item named or recorded with a reason; the M3 review checks
the list.

| Finding            | Where in M3                                                                             |
| ------------------ | --------------------------------------------------------------------------------------- |
| F-07               | Item 6: `completedSteps` paged on resume                                                |
| F-10, G19          | Item 6: supervisor-side validation, incompatible protocol version reported as such      |
| F-19               | Item 7: streaming routes in `RouteContract`                                             |
| F-21               | Items 2 and 3: plan expiry, pending question and task in job DTOs                       |
| G15, G39           | Item 3: names never as lone surrogates in JSON or SQLite; versioned step ref format     |
| G16                | Item 6: binary framing written down where workers use it                                |
| G18, G21           | Item 6: port promises match ADR-0013; created directories reported                      |
| G23, G24, G34, G36 | Item 8                                                                                  |
| G28                | Item 2: batch access checks for plans with many sources                                 |
| G30                | Item 2: selection over an incomplete listing                                            |
| G35, G37, G38      | Items 1 and 3: partial-file cleanup after a crash, `notResumable` on the wire, ADR-0017 |
| G45                | Item 5: names a target root cannot store                                                |

### Outcome (M3 review, 2026-12-20)

- Fixed: F-10, F-19, F-21 (task in job DTOs, review C-9), G15, G19 (P-4), G18 (P-5, port comments), G23, G24, G30 (C-6), G34, G35 (P-1, P-8), G36, G37, G38, G39 (with C-3).
- Partly fixed: F-07 (completed steps paged over IPC; repository paging deferred to M6), G45 (`EINVAL` maps to `INVALID_NAME`; scan-phase check and `invalidName` question deferred to M6: they need a probed name-rule capability per root and a dialog).
- Deferred with reason (decisions log 2026-12-20): G16 and G21 to M5 (plan workers use no binary streams and no plugin outputs in M3); G28 to the multi-user backlog (v1 has only the allow-all policy).

## Risks

| Risk                                                       | Mitigation                                                                                    |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Process tests are flaky or slow on a 3-core, 10 GB machine | Small files, short timeouts injected by configuration, at most 3 Vitest workers, `.test-tmp/` |
| A killed worker leaves partial files                       | Supervisor deletes announced partial files only after `isPartialFileFor` and location checks  |
| The server blocks on bulk I/O                              | All mutations in workers; an architecture test keeps `fs` writes out of server routes         |
| Lost events after a reconnect                              | `seq` with gap detection; `resync` reloads jobs over HTTP                                     |
