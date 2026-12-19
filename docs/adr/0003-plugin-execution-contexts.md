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

### Lifecycle (owner decision, 2026-12-19)

- Installing, upgrading and removing a plugin take effect only after a controlled restart of the
  application; nothing is installed, swapped or unregistered while the server runs. A package
  uploaded at runtime is only staged (unpacked, manifest and SDK range validated, permissions
  confirmed) in a pending area and becomes active at the next start; removal and upgrade are applied
  at startup the same way.
- Enabling and disabling stay immediate: disabling stops the plugin's host process and hides its
  contributions, enabling shows them again.
- Plugins are still added and removed without rebuilding the application and still run in their own
  processes.
- The restart is a controlled exit with code 75 behind the `ApplicationLifecycle` port (ADR-0012).
- `PluginPackageManager` reports whether a change takes effect `afterRestart` or `now`, so live
  installation can be added later by replacing the adapter only.

Why: live installation means swapping code and contributions in a running server and in open
clients, the most failure-prone part of a plugin system. A restart gives every change one well-tested
path (startup) while keeping the owner's workflow (no rebuild) intact.

## Alternatives considered

- Running plugin server code in the server process: rejected, one faulty plugin would stop fdash.
- `vm` or isolated-vm sandboxes: weaker isolation guarantees than a process, or a native addon.
- One shared host for all plugins: fewer processes, but one plugin can affect others. Kept open as a
  change scenario; the `PluginHostPool` port hides the choice (ADR-0011).
- Live installation and removal without a restart (the first brief): rejected by the owner for v1;
  kept possible behind `PluginPackageManager`.

## Consequences

- The permission model is defence in depth, not a security boundary against hostile code; the brief
  treats installed plugins as trusted by the owner.
- Each enabled plugin costs one Node process (its memory cost is measured in M5). Lazy activation keeps idle
  plugins stopped.
