# Mounted roots and plugin operations

Part of the [architecture overview](../architecture.md).

An archive opened as a folder is a mounted root: a path inside it carries `mount { source,
providerId }` (text `/media/a.zip//acme-zip.zip:/dir`, ADR-0004), so paths in tabs and jobs recreate
it after a restart. Enter mounts a file only when its extension matches a provider (confirmed by a
declared signature); signature-only matches are offered under "Open as" (`detectVfsProviders`).
Every listing in a mount looks at the outermost source file; a change closes the mount. `RootResolver` (application) reaches configured roots through `RootRegistry` and opens
mounts through the `PluginVfsProviderFactory` port; the pure mount table keeps them open while a
client, a job or a nested mount holds them. A `pluginOperation` plan step lets plugin code write
only its declared outputs (declared `file` or `directory` in the manifest) through core streams into
partial files announced with `stepStarted` and renamed into place when complete, so a kill never
deletes a finished output (STATUS C-70; the former `partialFile` and `outputDone` worker messages
were removed, OQ-15 A, worker protocol 8). In a job, plugin code runs in a plugin
sandbox process started by the worker (ADR-0013). Plugin UI is a plain HTML page in a sandboxed
iframe that talks to fdash only through validated `postMessage` RPC (`FRAME_RPC`) and reads files
through short-lived capability URLs. Plugins and fdash negotiate capabilities in a handshake
(ADR-0020). The frame host is built in M5 layer 5 (see [Plugin pages and viewers](plugin-pages.md)).

As built (M5 layer 6):

- Browsing. `PluginMountFactory` (application) implements `PluginVfsProviderFactory` over the
  plugin hosts (`MountHostCalls`): it picks the enabled provider, gives each mount an id and opens
  it in the plugin's host process (`vfs.open`, the plugin reads its file through `source.read`
  streams served by the host process from the core's provider, so archives nest). The host
  process remembers its mounts; after a host restart a call answers `mountClosed` and the factory
  opens the mount again transparently. A `vfs.read` holds a host lease (`lease()`) until its bytes
  are consumed, so an idle stop never cuts a download. Before each first listing page the factory
  compares the outermost source's size and mtime with those at open; a change closes the mount
  (`mounts.closed`, reason `sourceChanged`) and `OpenMount` reopens the new file.
- Holders. Each WebSocket connection reports the mounts its tabs show (`mounts.inUse`);
  `RootResolver.setClientMounts` holds them, `sweep` (every 15 s in `main.ts`) closes unheld
  mounts after the grace period, and `mounts.closed` reaches only the connections that showed
  them. The web moves tabs in a closed mount to the folder holding the archive (`leaveMounts`).
- A plugin that can no longer run has its work stopped by one function, `stopPluginWork`
  (application, M5-6): its active tasks and the plan and download jobs that run its operations or
  read its mounts are cancelled (`jobUsesPlugin`), its mounts close (`closeMountsOf`, reason
  `pluginUnavailable`) and its host stops. `DisablePlugin` calls it, a removal that takes effect at
  once too, and `create-core.ts` hands the host coordinator a `stoppingPluginDirectory`, so an
  auto-disable after crashes and a handshake failure stop the same things. That directory stores the
  new status and stops the work in the background: the host coordinator reports from inside a plugin
  call, whose caller may hold the job chain or the opening of the mount that stopping waits for
  (`plugin-stop.test.ts`).
- Jobs. `planPluginsLaunch` lists the plugins a plan job needs (providers of every mount in its
  paths, plugins of its `pluginOperation` steps); the worker (protocol v4) starts one plugin
  sandbox process per plugin (`PlanSandboxes`), opens every mount up front through its own
  `RootResolver` and `PluginMountFactory`, and runs the plan. `run_plugin_operation` (`fdash-job-runtime`)
  confines writes to the declared outputs (a `file` output exactly, a `directory` output strictly
  below), applies the conflict policy per file, writes each file through a partial file
  announced with `stepStarted` (so the existing resume and cleanup apply) and removes folders it
  created when the step fails.
