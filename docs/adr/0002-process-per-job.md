# ADR-0002: Process per job

- **Status:** Accepted
- **Date:** 2026-12-19

## Context

Copying or moving terabytes, archive extraction and plugin tasks can crash, hang or exhaust memory.
Brief principle 3 and section 7 require that such a failure never affects the server, the UI or other
jobs, and that every job is killable.

## Decision

Exactly one OS process per running job, started with `child_process.fork` through the
`ProcessLauncher` port (`ForkProcessLauncher`): a link with zod-validated JSON messages
(`@fdash-app/contracts` worker protocol) and raw binary streams, used only through the `MessageTransport`
port (ADR-0014; stdio `["ignore", "inherit", "inherit", "ipc", "pipe", "pipe"]`, fork IPC with
`serialization: "json"` plus binary pipes on fd 4 and 5), `detached: true` on POSIX so the worker leads its own process
group, and kill through `process.kill(-pid, signal)` so the worker and anything it started die
together. Workers exit when the link disconnects (`MessageTransport.onDisconnect`), so a worker never outlives
the server. A worker that needs plugin code starts a plugin sandbox process of its own (ADR-0013).
The child gets an explicit environment (no inherited secrets).

Probe results (`packages/adapters-node/src/process/fork-process-launcher.test.ts`, real processes,
5 consecutive green runs; `apps/worker/src/main.process.test.ts` runs the real worker entry):

| Property                                                   | Result                               |
| ---------------------------------------------------------- | ------------------------------------ |
| IPC round trip and orderly exit on `disconnect()`          | works, exit code 0                   |
| `kill("SIGTERM")` on the group also kills a grandchild     | grandchild gone within 3 s           |
| Worker in its own group exits when its parent is SIGKILLed | exits through the `disconnect` event |
| Exit listener registered after exit                        | called immediately                   |
| Missing entry module                                       | reported as a non-zero exit          |

## Alternatives considered

- `worker_threads`: rejected by the brief (a native crash or out-of-memory kills the whole process).
- A queue service (Redis/BullMQ): rejected by the brief (extra service, cannot reliably stop a running
  job).
- `spawn` with a custom pipe protocol: more code than `fork`'s IPC with no gain.

## Consequences

- Windows has no process groups in this sense; `ForkProcessLauncher` falls back to killing the child
  only, and a Windows adapter would need a job object. Recorded for the Windows change scenario.
- Each job pays a Node start-up (tens of milliseconds); acceptable for long operations. Short
  operations still go through the same path for uniform cancellation and isolation.

## Amendment 2026-12-24

The Rust core links a worker through the worker's stdin and stdout instead of fork IPC and descriptors 4 and 5
(ADR-0014, amendment of the same day). One process per job, the process group and the end with the link stay.
