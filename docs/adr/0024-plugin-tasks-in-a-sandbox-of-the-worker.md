# ADR-0024: Plugin tasks run in a sandbox process of their worker

- **Status:** Accepted (decided under owner delegation, 2026-12-22)
- **Date:** 2026-12-21

## Context

A plugin task is a job (brief 8.1, ADR-0002): it must be isolated, killable and must not affect
the server or other jobs. ADR-0010 decided that plugin code never learns roots or OS paths and reads
files through request messages to the supervisor, with the worker under the Node permission model
limited to the plugin's directory. ADR-0013 later moved plugin code in jobs (providers, operations)
into a plugin sandbox process started by the worker. M5 layer 3 implements tasks and needed one
model for both.

## Decision

- A `pluginTask` job runs in an ordinary worker process (core code only). The worker starts the
  plugin in a sandbox process: the same `apps/plugin-host` entry as the plugin host, told the
  context `task` in `lifecycle.hello`, under `--permission` with read access to the application
  code and the plugin's folder only (no writes, no network, no child processes, no workers), in
  the worker's process group (`ProcessSpec.sameGroup`), so killing the worker's group kills the
  sandbox. The sandbox speaks the WIT runtime interface (ADR-0023) over the worker's
  `MessageTransport`, validated on both sides.
- The worker `start` message of a `pluginTask` carries the roots the task may read: the job owner's
  readable roots when the manifest asks for `fs: "read"` (checked with `AccessPolicy`, read only,
  `writable: false`), none otherwise. The worker serves `files.stat`, `files.list-dir` (pages of
  1000) and `files.read` (a binary stream) from them; paths inside mounts are refused for now.
  Plugin code never sees an OS path.
- `kv` and `settings` are forwarded by the worker to the server (`storeRequest` and `storeResult`),
  which alone writes them (principle 5). `job.progress` is throttled to four updates per second;
  `job.ask` becomes a `choice` question of the job.
- A task's result (`plan` and/or `report`) goes back in the worker's `result` message as the
  runtime form; the server maps it, validates a plan like a core plan (stored for the preview,
  always confirmed) and stores the report (`job_reports`).

## Alternatives considered

- Plugin code in the worker itself under `--permission` (ADR-0010 as written): one process less,
  but the worker would run core code (file serving, IPC) and plugin code in one heap, and its
  permissions would have to allow both.
- File requests from the worker to the supervisor (ADR-0010): every byte would cross two process
  links and the server would do bulk file I/O, which principle 3 forbids.
- A sandbox in its own process group: a kill of the worker's group would leave it running.

## Consequences

- Supersedes the part of ADR-0010 that sends plugin tasks no roots and has the supervisor serve
  their files; its intent (plugin code learns no roots, reads only what it may) holds.
- The same sandbox serves provider and operation code in later layers (ADR-0013).
- A plugin task costs two processes. Reading inside mounts and `outputs` in tasks come later and
  answer `unsupported` until then. `http` came with m5-plan item 20 (2026-12-22): the worker makes
  a task's `http.fetch` within the manifest's `permissions.network`, so the sandbox keeps no
  network (`docs/architecture/plugin-commands.md` "HTTP in tasks").
