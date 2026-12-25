# ADR-0003: Plugin execution contexts

- **Status:** Accepted
- **Date:** 2026-12-19

## Context

Plugins (M5) contribute UI, commands, columns and tasks. Their server code must not be able to crash
the server or read and write arbitrary files, and plugins must work unchanged in a future desktop
shell (ADR-0006).

## Decision

Three contexts, as in brief section 11:

1. **Web context:** plain HTML pages in sandboxed iframes, talking to fdash only through
   `postMessage` via the `web` entry of `@fdash-app/plugin-sdk` (revised 2026-12-19, see below; first
   decided as ES modules loaded through an import map).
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
  uploaded at runtime is only staged (unpacked, manifest and API range validated, permissions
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

### Archive plugins and iframe UI (owner decision, 2026-12-19)

- **VFS providers from plugins.** A manifest declares `contributes.vfsProviders` (extensions, optional
  signatures). Opening a matching file mounts it as a read-only root (ADR-0004). Browsing (list,
  stat, read) runs in the plugin host; the provider reads the source only through the core
  (`source.read` over JSON-RPC, returning a binary stream id, served by the source root's provider),
  so nested archives and remote roots behave the same. Copying out of a mount is an ordinary core
  copy job. Revised 2026-12-19: the worker does not load provider or operation code itself; it starts
  a plugin sandbox process with read access to the plugin directory only and serves it the bytes
  (ADR-0013). Enter opens a file only when the extension matches (and a declared signature
  confirms it); signature-only matches (a `.docx` is a zip) are offered under "Open as".
- **Plugin operations.** `Operation` gains `pluginOperation { pluginId, operationId, input, inputs,
  declaredOutputs }`. The rule "plugins never write" is extended in exactly one way: plugin code may
  write its declared outputs, validated as targets, previewed, and written only through streams the
  core opens into partial files and renames atomically. Operations run as worker steps with progress,
  heartbeat and cancellation. Manifests declare operations (with `output: "file" | "directory"` and a
  JSON Schema form) and commands that build the plans; command keys are recommendations owned by the
  keymap, in canonical chord form. A finished output is renamed into place from the partial file
  announced with `stepStarted` (`outputDone` was removed, OQ-15 A); directories a failed step created are removed when empty.
- **Plugin UI in sandboxed iframes.** The React-and-import-map web extension is replaced: a plugin
  ships plain HTML pages for slots (viewer, side panel), shown in `<iframe sandbox="allow-scripts">`
  from the same origin via `CoreClient.pluginAssetUrl`. All communication is `postMessage` wrapped by
  `@fdash-app/plugin-sdk/web`, validated against `contracts/plugins/frame-protocol.ts` (per-method params
  and result schemas, `FRAME_RPC`; messages accepted only from the frame's own window). File content
  reaches a page through `file.url`, a short-lived read-only capability URL served over HTTP with
  `Range` (replacing `file.read` chunks); pages are served with `Content-Security-Policy: sandbox
  allow-scripts`; file-reading calls need `permissions.fs`. The browser cannot enforce
  `permissions.network` for a page that navigates its own frame. fdash passes the
  theme as CSS variables and forwards its own shortcuts; focus is handed over explicitly. Plugins need
  no framework, and a change of the fdash frontend framework does not break them.

Why: archives are the most requested Total Commander feature and the hardest test of the plugin
model (code that reads files, produces files and adds a virtual filesystem). Making it possible now,
in the foundation, costs little; retrofitting mounts into paths and jobs later would touch every
layer. The iframe boundary removes the shared-React coupling and gives a real browser-enforced
sandbox for plugin UI.

## Alternatives considered

- Running plugin server code in the server process: rejected, one faulty plugin would stop fdash.
- `vm` or isolated-vm sandboxes: weaker isolation guarantees than a process, or a native addon.
- One shared host for all plugins: fewer processes, but one plugin can affect others. Kept open as a
  change scenario; the `PluginHostPool` port hides the choice (ADR-0011).
- Plugins writing files directly (with a write permission): simpler for pack and unpack, but loses
  validation, preview, conflict handling and crash cleanup. Rejected; declared outputs keep all of it.
- Extracting an archive to a temporary folder for browsing: slow for large archives and uses disk;
  rejected in favour of streaming providers.
- Web extensions as React components through an import map (first brief): couples plugins to the
  fdash React version and runs plugin code in the app's origin. Replaced by iframes (owner decision).
- Live installation and removal without a restart (the first brief): rejected by the owner for v1;
  kept possible behind `PluginPackageManager`.

## Consequences

- The permission model is defence in depth, not a security boundary against hostile code; the brief
  treats installed plugins as trusted by the owner. The Node documentation says the same: code can
  bypass the model (for example `process._debugProcess`, or a worker started with empty `execArgv`
  where `--allow-worker` is granted).
- Added 2026-12-24: what the model leaves open is closed by fdash, not by the version of Node (`node:sqlite`, V8's
  flags, signals, Electron's native modules; docs/architecture/plugin-hosts.md). A list of removals can miss
  one, so the point above stands.
- Note for later (owner 2026-12-22): a WebAssembly component plugin (ADR-0037) is a real boundary,
  since it reaches nothing but the host functions the core imports into it (no files, network or
  processes of its own). If fdash ever accepts plugins from authors the owner does not fully trust,
  requiring them to be Wasm components (an "untrusted" install mode) is the path; see the backlog
  in brief section 16.
- Each enabled plugin costs one Node process while it is active. Lazy activation keeps unused
  plugins stopped, and idle shutdown (5 minutes by default) stops them again.

### Memory per plugin host (measured 2026-12-22, m5-plan item 23)

`pnpm measure:plugin-memory` (`tooling/startup/measure-plugin-host-memory.mjs`, after `tsc -b`)
starts plugin hosts as the server does (the built `apps/plugin-host/dist/main.js` through
`ForkPluginHostPool`, under the permission model) and reads `/proc/<pid>/smaps_rollup` after the
handshake and one command call. Node 26.15.0, Linux x86_64, 3-core development machine, two runs:

| Host for                                  | RSS        | PSS        | Private (USS) |
| ----------------------------------------- | ---------- | ---------- | ------------- |
| A minimal plugin (average of 4 hosts)     | 72.7, 73.2 | 43.3, 43.8 | 38.6, 39.1    |
| The checksum plugin (`dist/server.js`)    | 73.5, 73.9 | 44.1, 44.6 | 39.3, 39.9    |
| The archive-zip plugin (`dist/server.js`) | 72.5, 72.9 | 43.1, 43.2 | 38.4, 38.5    |

All figures in MiB. RSS counts the Node binary's shared pages in every process; PSS splits them,
so the sum of PSS is what the hosts cost together: about **44 MiB per active plugin**, about 39 MiB
of it private. The cost is the Node runtime and the host's own code; the built-in plugins add
under 1 MiB. Ten plugins active at once cost about 440 MiB, which matters on a small NAS; the
answers stay lazy activation and idle shutdown, and a shared host (one process with a
`worker_thread` per plugin) remains possible behind `PluginHostPool` if it is ever needed.
