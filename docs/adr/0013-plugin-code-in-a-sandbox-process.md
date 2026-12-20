# ADR-0013: Plugin code in a job runs in a sandbox process

- **Status:** Accepted (owner delegation, 2026-12-20)
- **Date:** 2026-12-19

## Context

A plan job can run plugin code: a VFS provider when copying out of a mounted archive, and the
plugin's operation in a `pluginOperation` step (pack, unpack). The first design (ADR-0003, brief 7.1)
loaded that code into the job worker itself, with read access to the plugin directory and to the
outermost source file. The worker, however, also holds the job's roots with read and write access
(it executes the copy). Under the Node permission model the flags apply to the whole process, so
plugin code loaded there would inherit write access to every root of the job, and the operation's
"writes only declared outputs" rule would be a convention, not an enforced boundary. The scenario
review (architecture-review.md, gap G1) flagged this.

## Decision

- The job worker never imports plugin code. When a plan needs it, the worker starts a **plugin
  sandbox process** through `ProcessLauncher`, connected to the worker with a `MessageTransport`
  (ADR-0014).
- The sandbox runs under `--permission` with read access to the plugin's directory (and the Node
  runtime) only: no write access, no network, no child processes, no worker threads, no OS paths of
  user data.
- Everything the plugin reads (the mount's source bytes, the operation's inputs) is served by the
  worker through the core's VFS providers as binary streams; everything it writes (operation outputs)
  goes back as binary streams that the worker writes into partial files with confinement checks
  (`Confinement.confineTo`) and renames into place as each output completes, reporting `outputDone`
  so the supervisor stops treating it as partial; on failure, directories the step created below a
  directory output are removed when empty.
- The worker protocol names the plugin code a plan needs (`WorkerPluginCodeSchema`: id, version,
  directory, server entry); the directory is an OS path used only to start the sandbox.
- Cancellation, heartbeat and kill cover the sandbox: it is a child in the worker's process group,
  so killing the job kills it too.

## Alternatives considered

- Load plugin code into the worker with a single-file read permission for the source (the previous
  design): the write permission the worker needs for its roots leaks to the plugin. Rejected.
- Run copy-out and operations in the plugin host: the host would hold job state and file streams, and
  a hung operation could not be killed as a job. Rejected; jobs keep their own process.
- Two kinds of worker (with and without plugin code) with different permissions: the copy part of a
  copy-out job still needs write access, so the split would only move the problem.

## Consequences

- One more process per job that uses plugin code (Node start-up, tens of milliseconds); jobs without
  plugin code are unchanged.
- Throughput of copy-out and pack/unpack depends on the binary stream between worker and sandbox,
  measured by the ADR-0014 throughput test (about 0.7 to 1.0 s per GiB locally).
- The sandbox entry, its RPC and the stream plumbing are built in M5. Until then the protocol type
  and this decision constrain the design.
- Brief 7.1 rule 5, 8.1 and 8.8 describe the sandbox; ADR-0003 points here.
