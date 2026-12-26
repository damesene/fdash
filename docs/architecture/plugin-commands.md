# Plugin commands and tasks (M5, layer 3)

Part of the [architecture overview](../architecture.md).

- **Commands.** `InvokePluginCommand` (application) checks access to the plugin and read access to
  the selection, that the plugin is enabled and declares the command, and calls `commands.invoke`
  in the plugin host. The action decides the answer: a message, a started task (a `pluginTask` job
  with the plugin's version), a plan (checked like a core plan and stored as a pending plan the user
  must confirm), a folder to open, or a form (plugin API 0.5, capability `forms`). The form waits in
  the application's `PendingForms` (in memory, 30 minutes, at most 20 per user) with the plugin's
  `submit-command` and `context`, which never reach the browser; `SubmitPluginForm` checks the
  answer with the domain's `plugin_form.rs` and runs that command where the form was opened,
  with `formValues` and `formContext`. The web app shows it in `PluginFormDialog` (ui-kit `Modal`
  and `FormFields`). Routes `POST /plugins/:id/commands/:commandId`,
  `POST`/`DELETE /plugins/:id/forms/:formId`.
- **Plugin columns.** `ComputePluginColumn` (plugin API 0.5, capability `columns`) checks access, that
  the plugin is enabled and declares the column, stats the paths (at most 200) and calls
  `columns.compute` in the plugin host once for the entries it has no value for; values are kept
  in a 10,000-entry cache keyed by plugin, version, column, path, size and modification time.
  Route `POST /plugins/:id/columns/:columnId`. In the web app `usePluginColumnCells` asks per
  column for 50-row blocks of the rows the `FileList` reports on screen (`onVisibleRange`) through
  React Query and fills the rows' `extra` cells; the listing never waits for them, and the
  two-line rows show no plugin columns.
- **Host imports.** The host and the sandbox serve `log`, `kv` (scopes `global` and the caller's
  `user`) and `settings` (read); `files` (read-only), `job.progress` and `job.ask` only in a task.
  `kv` and `settings` always reach the server's `PluginStore` (SQLite `plugin_kv`,
  `<config>/plugin-data/<id>/settings.json`, format 3 with a revision and sets, ADR-0053); the worker forwards them
  (`storeRequest`). The owner edits the settings through `GetPluginSettings` and
  `UpdatePluginSettings` (`GET`/`PATCH /plugins/:id/settings`, API 5.1.0): the manifest's form
  schema is checked by the domain (`plugin_form.rs`), a change is partial and based on a revision
  (ADR-0019), and `secret` fields are answered only as set or not. `?set=phone` changes what differs on a
  phone, never a secret; `settings.get` answers the values of the device the user called from
  (`PluginCaller`, from `x-fdash-device`): remembered with the call in `PluginProcess`, stored with the task of a job
  (`JobTask.device`), part of the key of cached column values. Renditions and mounts use Everywhere. `ListPluginSettings` answers all at once and leaves out what cannot be read. The web app draws the form with
  the ui-kit `FormFields` from web-core's `formFields`/`formAnswer`. Every host
  capability is one the core offers; a context that cannot serve an import answers
  `unsupported`.
- **Tasks** (ADR-0024). The `JobCoordinator` asks `PluginTasks` before starting a task: the plugin's
  location, the readable roots (manifest `fs: "read"` and `AccessPolicy`) and the caller; a changed
  plugin version is recorded on the job (OQ-5). The worker starts the plugin process with context
  `task` as a sandbox in its own process group (Node permission model: read access to the
  application and the plugin folder only), calls `tasks.run`, serves files over binary streams,
  throttles progress and turns `job.ask` into a `choice` question. `$/cancel` tells the plugin a
  job was cancelled; the supervisor's escalation kills worker and sandbox together. The result
  goes back to the server, which stores a plan for the preview and the report (`job_reports`,
  `GET /jobs/:id/report`). Recovery marks tasks of removed plugins `notResumable`; disabling a
  plugin cancels its tasks.
- **HTTP in tasks** (brief 8.8). A task's `http.fetch` is made by the worker, never by the sandbox
  (which has no network): `PluginTasks` passes the manifest's `permissions.network` in the
  `pluginTask` start (`network`, worker protocol 7 and later), `fdash-job-runtime` `task_http.rs` checks the URL
  (`http:` or `https:`, no credentials, a listed host on the scheme's default port
  or on its listed port, `*.domain` for subdomains) and calls the `HttpClient` port
  (`UreqHttpClient` in `fdash-adapters`; no redirects followed, 30 s default
  and 120 s maximum timeout, aborted with the job). The body goes to the plugin on a binary
  stream. A request body is text only; the plugin host context answers `unsupported`.
- **Web.** The enabled plugins' commands are registered as `plugin.<command id>` (their own titles
  and icons, `fromPlugin`) and listed in the file menu and in More (`MenuState.pluginCommandIds`)
  while their `when` clause holds; `usePlugins` runs them and shows the plan preview (Run or
  Cancel; `usePlanPreview` keeps it open until the core took the plan, with the reason when it refuses; a lost answer closes it, as the job may exist; its
  operations are a ui-kit `LongList` whose rows and filters are web-core `planRows` and `planFilters`: an edited file takes
  one line, a folder says once what most of its files have in common, and counts lead to what needs a look) and a task's report (`job.showReport`, a `DataTable` with Copy).
- **When clauses** (ADR-0025). The language (parser with positioned errors, total evaluator, the
  key names `WHEN_CONTEXT_KEYS`) is in `contracts/src/when/`, used by the discovery (a clause that
  does not parse fails the plugin; unknown keys are logged once per plugin) and by web-core, which
  computes the values in `commands/when-context.ts` (`whenContext`, `whenLookup`: targets by
  "marked, else cursor", extensions, writability, mounts, the tab's view state, layout, input,
  host and platform capabilities). A plugin command whose clause is false is disabled; menus hide
  disabled plugin commands, the registry ignores their keys.
- **Command looks** (ADR-0025, ADR-0026). `commandLook` (web-core `commands/command-look.ts`) gives
  a command's title and icon now: the first of its `variants` whose clause holds, else its own;
  `MenuState.lookOf` and apps/web `commandView` feed menus, More, the action bar, the header and
  the function-key bar from it. A plugin command's `iconSvg` (sanitised at discovery by
  `fdash-adapters` `plugins/svg_icon.rs`, carried by `GET /plugins`) and its plugin badge are
  drawn by ui-kit `Glyph` (a CSS mask from a `data:` URL, never inline markup).
- **Command categories** (owner decision 2026-12-21). A command may name a shared `category` and a
  plugin may declare categories (`contributes.categories`, `{ id, title, icon? }`); both optional.
  One rule resolves them, `resolveCommandCategories` in `contracts/src/plugins/command-categories.ts`
  (well-known ids `WELL_KNOWN_COMMAND_CATEGORIES` win, then the first declaration by plugin id,
  else a title made from the id): the discovery logs its warnings (clashes, undeclared ids) and
  `GET /plugins` carries `category` and `categories` (icons sanitised like command icons). The web
  side is the feature module `command-categories` ([Features are modules](modules.md)): web-core
  `modules/command-categories/` holds `well-known.ts` (titles and icons of the well-known ids) and
  `command-category.ts` (`pluginCategories`; `categoryGroups`, the module's `pluginCommandGroups`),
  apps/web `modules/command-categories/` the well-known titles. The core offers generic command
  groups: `CommandGroup { id, look }`, a module contribution `pluginCommandGroups` (groups by the
  command id a plugin declares; `pluginCommands` puts `Command.group` on each plugin command, the
  first module's group winning), `groupEntries` (`commands/group-entries.ts`, called once in
  `menuEntries`: the core's commands, then the plugins' entries after `separatorBefore`, sorted by
  title; a group with two or more commands is a `MenuSubmenuEntry` with `children`, one with a
  single command shows it inline) and `groupedTitle` ("Group › Title" on the shortcuts page).
  Without the module no command has a group and menus list plugin commands flat, sorted by title.
  ui-kit `Menu` draws a `MenuItem` with
  `children` as a submenu: a Radix popover flyout beside the item on fine input
  (`menu-submenu.tsx`: hover, Right Arrow or Enter opens it, Left Arrow or Escape closes it), a
  drill-down in the sheet on coarse input (`menu-drill.tsx`: a "‹ <submenu>" back row, a Back
  entry that returns to the parent level first). The choice is made in `Menu` only.
- **Built-in plugins.** `plugins/<id>/` with `manifest.json` and a Vite bundle `dist/server.js`
  (the SDK bundled in); Checksum hashes the selection with a pure JavaScript SHA-256 while the bytes
  stream.
