# ADR-0010: Plugin tasks get no roots and read files through the supervisor

- **Status:** Superseded by ADR-0024 (accepted under owner delegation 2026-12-20; superseded 2026-12-22)
- **Date:** 2026-12-19
- **Superseded:** ADR-0024 (2026-12-22) runs plugin code of a task in a sandbox process of its
  worker, which serves the job owner's readable roots read-only; the intent below (plugin code
  learns no roots or OS paths and reads only what it may) still holds.

## Context

Plugin tasks run as jobs in worker processes (brief 8.1). The worker protocol originally sent every
job the roots with their OS locations. Plugin code runs in that process; brief 8.8 says process
isolation is not a sandbox, file access for plugins is read-only and limited, and plugin secrets stay
on the server. The architecture review (F-06) asked to decide this before the protocol is frozen.

## Decision (proposed, implemented in the contract)

- The worker `start` message is a union on the job kind. `plan` jobs receive the roots they touch,
  with a provider union (`local` with `osPath` today). `pluginTask` jobs receive no roots and no
  provider details.
- In M5, plugin tasks read files through read-only request messages to the supervisor (`fs.list`,
  `fs.stat`, `fs.read`), which checks them against the plugin's permissions and serves them through
  the core's `VfsProvider`s. Plugins change files only by returning plans.
- The plugin task worker runs under the Node permission model with filesystem access limited to the
  plugin's own directory.

## Alternatives considered

- Same `start` message for both kinds: plugin code would learn every OS path and, for remote
  providers, credentials.
- Running plugin tasks in the plugin host instead of a worker: loses the job isolation and
  cancellation guarantees of ADR-0002.

## Consequences

- Reading files in plugin tasks costs an IPC round trip per call; acceptable for the expected tasks
  (checksums, reports). Large reads are streamed in chunks.
- The request messages are added to `@fdash-app/contracts` in M5.
