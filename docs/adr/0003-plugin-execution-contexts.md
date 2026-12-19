# ADR-0003: Plugin execution contexts

- **Status:** Accepted
- **Date:** 2026-12-19

## Context

Plugins (M5) contribute UI, commands, columns and tasks. Their server code must not be able to crash
the server or read and write arbitrary files, and plugins must work unchanged in a future desktop
shell (ADR-0006).

## Decision

Three contexts, as in brief section 11:

1. **Web context:** ES modules loaded by the SPA through an import map, using only the `web` entry of
   `@fdash/plugin-sdk`.
2. **Plugin host process:** one Node process per plugin (`apps/plugin-host`), started through
   `ProcessLauncher` with the Node permission model, speaking JSON-RPC 2.0 over the IPC channel. It
   reads files only through the SDK's VFS API (served by the core) and changes files only by returning
   plans.
3. **Plugin tasks:** run inside a job worker (ADR-0002), with the same isolation and cancellation as
   built-in jobs.

Permission model probe (`fork-process-launcher.test.ts`, "Node permission model"), with
`--permission`, read access to one directory and write access to a subdirectory only:

| Capability                                      | Result              |
| ----------------------------------------------- | ------------------- |
| Read inside the granted directory               | allowed             |
| Read outside it                                 | `ERR_ACCESS_DENIED` |
| Write inside the granted directory              | allowed             |
| Write outside it                                | `ERR_ACCESS_DENIED` |
| Network (`net.connect`) without `--allow-net`   | `ERR_ACCESS_DENIED` |
| `child_process` without `--allow-child-process` | `ERR_ACCESS_DENIED` |
| `worker_threads` without `--allow-worker`       | `ERR_ACCESS_DENIED` |
| `process.permission.has()`                      | reports correctly   |

The plugin host therefore gets read access only to its own plugin directory and the Node runtime, and
no write, network, child process or worker access unless its manifest asks for it and the owner
enables it.

## Alternatives considered

- Running plugin server code in the server process: rejected, one faulty plugin would stop fdash.
- `vm` or isolated-vm sandboxes: weaker isolation guarantees than a process, or a native addon.
- One shared host for all plugins: fewer processes, but one plugin can affect others. Kept open as a
  change scenario; the `PluginGateway` port hides the choice.

## Consequences

- The permission model is defence in depth, not a security boundary against hostile code; the brief
  treats installed plugins as trusted by the owner.
- Each enabled plugin costs one Node process (its memory cost is measured in M5). Lazy activation keeps idle
  plugins stopped.
