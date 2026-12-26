# Plugin lifecycle and restart

Part of the [architecture overview](../architecture.md).

Installing, upgrading and removing plugins are staged by `PluginPackageManager` and applied at the
next start; enabling and disabling are immediate (ADR-0012).

- **Packages (M5 L4).** `FsPluginPackageManager` (`fdash-adapters` `plugins/package/`) takes an upload
  in two calls (OQ-4): `POST /plugins` streams the `.fdplug` zip (raw body, like
  `PUT /fs/upload`) into `<config>/plugins/.staging/<token>/`, unpacks it with its own zip reader
  (`zip_extract.rs`: no links, absolute or `..` paths, encryption or Zip64, no two names equal
  when case-folded, no file that is also a folder; entry, size and CRC limits), reads it with the discovery's `read_plugin_package` and the manifest check (`check_manifest.rs`), refuses built-in
  ids and the installed version, and answers the token, the plugin and its permissions.
  `POST /plugins/staged/:token/confirm` moves the package to `.pending/<id>/package/` (it expires
  unconfirmed after 30 minutes); `DELETE /plugins/:id` writes `.pending/<id>/remove.json`
  (`deleteData`), `DELETE /plugins/:id/pending` discards the change. One pending change per plugin.
- **Apply at startup.** `PluginManager` applies them before discovery: removals, then
  upgrades (the old version folders move aside and come back on failure), then installs; staged
  packages never confirmed are deleted. A removal with `deleteData` also deletes
  `plugin-data/<id>/`, the plugin's `plugin_kv` rows and its state
  record. A failed change stays pending and is shown on its plugin as `pendingError`; the server
  starts anyway. `moving.json` is written before a package moves into its place. The folder of an applied change stays until
  `note_applied` stored the source and deleted what had to go (`finish_applied`), so a start that stopped anywhere is
  finished by the next one; until then an installed plugin is `failed` with the reason, the restart is offered, and another change of
  it is refused (`CONFLICT`, `restartFirst`). One whose `moving.json` or `source.json` cannot be read can only be removed.
  Dropping a change (`drop_change`, for a cancel and for a new one) first puts back a version that stands aside. A folder with none of `package/`,
  `remove.json` and `moving.json` is a rest and is removed first (M5-14). A refused upload's body is read
  for at most 1 MiB more, then its connection is closed (M5-25).
- **Listing.** Each pending change is added to its plugin; a new plugin whose
  install is staged is listed `disabled` with `staged: true` (no contributions, cannot be enabled).
  `ListPlugins` answers `restartRequired` while any change is pending.

A restart follows the pure state model
`idle`, `scheduled` (mode `afterJobs`, holds queued jobs, cancellable), `restarting`, and ends in
the restart of `ApplicationLifecycle`: the adapter exits with code 75 and Docker's
`restart: unless-stopped` starts the container again. Clients compare `startId` after reconnecting.

- **`RestartCoordinator`** (application, `restart_coordinator.rs`) drives the model: `GET`,
  `POST` (mode `now` or `afterJobs`) and `DELETE /system/restart` call it through `GetRestartState`,
  `RequestRestart` and `CancelRestart` (`manage` on the system). Its view adds `pendingChanges`,
  `runningJobs` and `startId`; every change is published as
  `system.restart`, which the WebSocket sends to every user.
- **Jobs during a restart.** The `JobCoordinator` implements `RestartJobs`: `hold_queued` keeps
  queued jobs from starting (a queued job's `job.updated` and its view then carry
  `holdReason: "restart"`), new uploads are refused with `CONFLICT`, `interrupt_running` stops
  the running workers (asked first, killed after 2 s), saves the steps they still report and marks
  their jobs `interrupted` (they resume after the start), and
  `on_running_jobs_changed` reports the count after every step, so `afterJobs` restarts when the last
  running job ends. The restart itself runs after the request was answered.
- **Coming back.** The composition wires `ProcessExitLifecycle` with the shutdown of a signal (HTTP and
  WebSocket, mounts, plugin hosts, the database). In Docker the restart policy starts the
  container again (`tooling/docker/check-image.sh` checks it); in development and e2e the
  supervisor `tooling/dev/src/supervise.ts` starts the server again on exit code 75 (`pnpm dev`
  also builds the core on a source change and restarts it after a good build).
- **Plugin repositories** (ADR-0047). The crate `rust/modules/plugin-repositories/` holds all of it ([Modules of the core](core-modules.md)). Its `rules/` know the sources (today the standard
  repository alone), the index, which version fits and what is offered, and hold the use cases; the ports are `PluginRepositoryClient` (network) and `PluginIndexStore` (the last
  index). `GET /plugin-repositories` asks nobody, `POST /plugin-repositories/:id/refresh` reads the index again, and
  `POST /plugin-repositories/:id/packages` downloads a version and stages it exactly like an upload, so the confirmation is the same
  one. `ProcessRepositoryClient` (`io/`) starts one process for each request
  ([Processes](rust-processes.md)). A staged package keeps its source (`.pending/<id>/source.json`), which moves to the plugin's
  record at the restart. The process reaches no `https:` server at a private address (`UreqHttpClient::for_public_hosts`). A download goes on when
  its browser is gone, within the limits of the process. The staged answer says `downgrade` and `otherSource`; without `?keepData=true` a plugin from another source
  loses its settings and data at the restart.
- **File types page** (OQ-11, owner decision 2026-12-22). "File types" is
  a page of the settings (`ui/settings/file-types-page.tsx`): the viewers the user chose for good, then every file type of the enabled plugins as a ui-kit `InfoCard`
  (icon, extensions, MIME types, plugin, viewers), sorted by title. web-core `fileTypesOverview`
  computes it with `viewersFor` per extension, so the default marked ("default", or "default for
  .log" when it opens only some of the type's extensions) is exactly what opening a file would
  choose, the user's "Always use" choices and this device's input included. Modules add sections
  through `fileTypesSection()`. Editing the choice among plugins that disagree is deferred (OQ-11).
- **Repositories in the UI.** The module `plugin-repositories` ([Features are modules](modules.md)) adds "Available" to the plugins page and
  the updates to "Installed". Its downloads run one at a time in `PluginDownloads`, outside the components, which also keeps the result until the page is open. A downloaded package goes to
  the page's own confirmation (`usePluginAdmin` `ask`; a second package waits until the first is decided), which names first and marks the permissions an update adds
  (`stagedPermissions`), warns of an older version and asks about the data of another source.
- **In the UI** (brief 11.11). The plugins page is a page of the settings (`ui/settings/plugins-page.tsx`,
  `plugin-entry.tsx`, `plugin-page.tsx`, `plugin-change-dialogs.tsx`; data and actions in
  `features/plugins/use-plugin-admin.ts`, texts and rules in web-core `plugins/plugin-admin.ts`):
  each plugin in one row with status, reason, pending change and a switch; on its own page also facts, permissions and Remove
  (keep or delete data), "Keep as it is" (cancel the change), "Install from file…" (upload, then the
  confirmation with permissions and the trust statement), and in the strip below the restart notice
  ("Restart now", "After jobs finish", or the scheduled restart with its cancel). The restart state
  lives in the query cache (`features/system/use-restart.ts`), set by `system.restart` and reloaded
  on `plugins.changed` and resync. A command can ask for attention (`Command.attention`, an i18n
  key): `settings.open` does while changes wait, so its menu item and the logo (`menuAttention`)
  show a dot (ui-kit `AttentionDot`, the note as `aria-description`). Held queued jobs read
  "Waiting for application restart" and the jobs list offers `restart.cancel`. `RestartOverlay`
  (ui-kit `BusyOverlay`, "Restarting…") shows from the moment a restart begins, asks for the state
  every second and reloads the page once another `startId` answers. A plugin newly
  `autoDisabled` is announced once (`newlyAutoDisabled`, `usePlugins`). Plugin commands reach the
  phone's More menu through `pluginMenuCommandIds` (already since M5 L3).
