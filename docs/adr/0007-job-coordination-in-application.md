# ADR-0007: Job coordination in the application layer

- **Status:** Accepted
- **Date:** 2026-12-19

## Context

The first brief put the "job supervisor" (queue, lanes, limits, state transitions, persistence) in
`apps/server`. That made the most important policy of the product untestable without processes and
tied it to the server app. The owner chose option B in phase A (decisions-log, Q1).

## Decision

- `JobCoordinator` in `packages/application` owns queueing, lanes, concurrency limits, state
  transitions (the domain state machine), persistence through repository ports and events.
- The `WorkerPool` port (application) is implemented in `adapters-node`; it only spawns, messages and
  kills worker processes through `ProcessLauncher`, and reports `WorkerEvent`s and a
  `WorkerExitReason` (`completed`, `crashed`, `unresponsive`, `killedAfterCancel`, `protocolError`).
- The server never imports `job-runtime`; the worker entry path is injected by the composition root.
- In the brief, "supervisor" means these two together.

## Alternatives considered

- Supervisor entirely in `apps/server` (first brief): policy mixed with process handling, testable only
  with real processes.
- Supervisor entirely in `adapters-node`: the same problem one layer lower.

## Consequences

- Scheduling and recovery are unit-tested with `FakeWorkerPool` and in-memory repositories; real
  processes are needed only for the isolation suite (M3).

## Amendment 2026-12-20 (M3 review C-1)

Use cases never save a job's status. `JobScheduler.submit` saves a new job (idempotent by id), `resume` and `discard` run on the coordinator's serial chain like cancel and answer, and `discard` publishes `job.removed`. A status the coordinator could not save is kept in memory and published until a save succeeds.
