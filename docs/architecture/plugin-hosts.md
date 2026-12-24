# Plugin manager and plugin hosts (M5, layer 1)

Part of the [architecture overview](../architecture.md).

- **Discovery.** `PluginDiscovery` (`FsPluginDiscovery`) reads manifests only, never plugin code:
  built-in plugins from `<app>/plugins/<id>/`, installed ones from `<config>/plugins/<id>/<version>/`
  (the newest version folder wins, with a warning). An unreadable or inconsistent package is listed
  as `failed` with a reason, never dropped.
- **Catalog and state.** `PluginManager` (application, implements `PluginRegistry`) builds the
  catalog with `buildCatalog`: it checks each manifest against what this fdash offers
  (`checkManifest`: id prefixes, duplicates, SDK range against `PLUGIN_SDK_VERSIONS`, required host
  capabilities) and merges the stored state from `PluginStateRepository`
  (`<config>/plugins/state.json`, versioned, with a revision). A new plugin is enabled; a built-in
  plugin wins over an installed one with the same id. Statuses are `enabled`, `disabled` (by the
  owner), `autoDisabled` (after crashes, stored) and `failed` (recomputed at each start, never
  stored). Enable and disable are serialised, take effect at once and publish `plugins.changed`.
- **Hosts.** `PluginHostCoordinator` (application) owns the lifecycle policy: lazy activation on the
  first call (start, handshake, `activate`), the per-call timeout (a timeout kills the host and counts
  as a failure), idle shutdown (`sweepIdle`, run every 30 s by `main.ts`), restart with backoff (the
  next call after 1 s, then 5 s, starts the host again; calls during the backoff fail fast with
  reason `restarting`) and auto-disable after 3 failures within 10 minutes (brief 8.10).
  `ForkPluginHostPool` (adapters-node) does process mechanics only: one `apps/plugin-host` process
  per plugin under `--permission` (read access to the host code and the plugin folder, no writes,
  no network whatever the manifest lists, because Node's `--allow-net` cannot be scoped to hosts:
  M5-1; no child processes) and `--max-old-space-size` (`plugins.maxHeapMegabytes`, also given to
  job sandboxes, which do not inherit their worker's limit: M5-17), JSON-RPC calls with timeouts and
  validation of every message (an invalid one kills the host as `protocolError`).
  `plugin-process-limits.process.test.ts` proves a host whose manifest lists hosts and a task's
  sandbox reach no listener, and that both end as crashed over the heap limit.
  `intruder.conformance.ts` tries every known way to read, write, connect, start and signal from a real host
  and a real sandbox, against both cores.
  **What the permission model leaves.** Two things a plugin's process starts without, by flags both cores pass with
  `--permission` (`permissionArgs`): SQLite, which opened files by itself until Node 26.15.1
  (`--no-experimental-sqlite`), and the right to change V8's flags, some of which write files
  (`--freeze-flags-after-init`; Electron ignores it). The rest `withhold` (`apps/plugin-host/src/withheld.ts`)
  replaces for good before the plugin is loaded, also in the exports of the built-in modules: `process.kill`,
  `_kill` and `_debugProcess`, `os.setPriority`, `v8.setFlagsFromString`, `process.binding` and
  `process._linkedBinding`, which in Electron leads to native modules that start programs; and it switches off
  Electron's reading of `.asar` archives, which asks for no right either. The host keeps the original of one
  only to end its own process, bound to a pid read before. It loads no plugin on a Node older than
  `MINIMUM_NODE` (`node-version.ts`). This is hardening in the realm the plugin shares
  with the host, no security boundary; `docs/plugins.md` ("What a plugin's process can do") names what is left.
  Electron runs plugins only under the Node core; with the Rust core the desktop app brings a plain Node (ADR-0041).
  A separate user, seccomp or namespaces are not used (decisions log, 2026-12-24).
  **Memory recycling** (ADR-0034 follow-up d): once no call or lease of a host runs, the
  coordinator reads `PluginHostPool.memoryUsage` (the host's resident set; adapters-node
  `processResidentBytes`: `/proc/<pid>/status` on Linux, `ps` on other POSIX systems,
  `tasklist` on Windows) and releases a host above `plugins.recycleAboveMegabytes` (default 600) so the next call
  starts a fresh one, without counting a failure; 3 recycles within the crash window are logged as
  an error once per streak (`memory-recycling.ts`, `plugin-memory-recycling.process.test.ts`).
- A plugin process ends when its link does, but one in an endless loop never hears of it. So a job worker
  kills its sandboxes before it ends, also when its server was killed, and on Linux the start of a server
  kills the hosts a killed one left behind (on Windows children end with their parent). A host names its
  owner on its command line, `--fdash-host-of=<device>:<inode>:<server pid>` of the data folder, and is
  killed only when the folder is this server's and its parent is no longer the server that started it: a
  host of another instance, or of a server that still runs, is never hit.
  A worker that is killed or runs out of memory ends no sandbox. The Rust core ends what is left of the
  group (on Windows the job object) of every process it started once that has ended, on Linux before it
  collects the process, as long as the group's number cannot be another one's. The Node core does it on
  Linux by the rule for hosts: a sandbox names its job and worker, `--fdash-sandbox-of=<job>:<worker pid>`,
  and is killed alone, never by the number of the worker's process group, which may be another one's by then.
- **Handshake.** The core calls `lifecycle.hello` (host version, SDK versions, capabilities, the
  context `host` or `task`, the plugin id); the plugin process loads the server entry and answers
  the plugin's SDK version and its required and used capabilities. The coordinator refuses an
  incompatible answer before calling `lifecycle.activate`. The exchange (`exchangeHello`,
  adapters-node) and the rule (`incompatibility`, application: a missing required capability or
  another SDK line) are one implementation each, used by the host, a task's sandbox and an
  operation sandbox alike (M5-5), so a plugin its host refuses runs no task or operation either. Both sides use `RuntimePeer`
  (adapters-node) over the generated runtime interface (M5 layer 3), so every message is validated
  on both ends. A plugin process ends itself with SIGKILL (also when plugin code calls
  `process.exit`), because under the Node core a normal exit can hang on the pending read of the binary pipe.
- **Output of a plugin.** `console.log` and `process.stdout` of a plugin go to the stderr of the Rust core, never into
  the link, which is the process's stdin and stdout ([Rust processes](rust-processes.md)). A plugin that writes to
  descriptor 1 itself ends its own process as `protocolError`; the reason is in the core's log.
- **API.** `GET /plugins`, `POST /plugins/:id/enable` and `POST /plugins/:id/disable` (idempotent,
  access-checked by `ListPlugins`, `EnablePlugin` and `DisablePlugin`); disabling stops the
  plugin's work (`stopPluginWork`, see [Mounted roots and plugin operations](mounted-roots.md)).
  `plugins.changed` reaches every client over the WebSocket.
