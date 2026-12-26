# Features are modules

Part of the [architecture overview](../architecture.md).

Optional features (the first is type to filter, owner decision 2026-12-21) are modules that can be
switched off or removed without touching the rest (AGENTS.md "Features are modules"):

| Side      | Folder                                                                                                                  | Wired in at                                                                               |
| --------- | ----------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| web-core  | `packages/web-core/src/modules/<name>/` (pure state, commands, contributions)                                           | `modules/registry.ts` (`MODULE_REGISTRY`, with the `enabled` flag) and `modules/index.ts` |
| apps/web  | `apps/web/src/modules/<name>/` (the `WebModule`: strings and an instance with commands, state and UI)                   | `modules/registry.ts` (`WEB_MODULES`)                                                     |
| contracts | `packages/contracts/src/modules/<name>/` (its `defineUserData` declaration; only a module with per-user data, ADR-0032) | `modules/registry.ts` (`USER_DATA_REGISTRY`) and `modules/index.ts`                       |
| core      | `rust/modules/<name>/` (a crate: routes, use cases, I/O; only a module with a larger part in the core, ADR-0056)        | `server/src/modules.rs` (`MODULES`), two `Cargo.toml` and `RUST_MODULES`                  |

- A web-core module (`CoreModule`) contributes default keys (merged into `DEFAULT_DESKTOP_KEYMAP`),
  entries of the phone's action bar lists (`withModuleEntries`, placed after a named item, into
  `DEFAULT_ACTION_BAR_ORDER`), entries of the fixed menus (`menus`, placed after a named item,
  optionally only while they can run), job actions (`jobActions`: a command on one job, with the
  keys of its text and name; its `lead` is the glyph at the start of the tile of a job it applies
  to where the core puts none, `card` a button on the job's outcome card before the core's; read by
  `jobTile` and `JOB_CARD_COMMAND_IDS`; the core's own job actions use the same model,
  `jobs/job-actions.ts`), groups of plugin commands (`pluginCommandGroups`, read
  by `pluginCommands`; menus show a group as a submenu), a drawer swipe of the single layout's
  pager (`drawerSwipe`: whether a swipe to the right pulls in the places drawer instead of turning
  to the previous tab, read by `swipeOpensDrawer`), settings (`settings`: on/off choices with a
  label key, a category and a section, `ComposedModules.settings`; their type and default are declared in
  contracts with `defineModuleSettings`, their values are the user's settings `modules["<module id>.<key>"]`,
  read through `moduleSetting`; values of a module that is switched off or removed stay untouched), members of the web app manifest (`webManifest`, merged in module order into
  `ComposedModules.webManifest` and read when the app is built, see [PWA](pwa.md)) and a command factory. A command on one of a module's own
  items gets it as the generic `targetItem` (an id the module chooses); a job action gets its job as
  `targetJobId`. Only enabled modules contribute
  (`ENABLED_MODULES`); the app's half runs only while web-core enables it (`isModuleEnabled`).
- The shell reaches the app's modules through generic extension points only (`useModules`,
  `useModuleShell`): commands registered in the registry, `type(text)` (text typed in a file list;
  nothing happens without a module taking it), `narrowing(tab)` (a `ListingNarrowing` for
  `usePanelView`), `panelFooter(panel, tabId)` (rendered by each layout at the bottom of a panel:
  above the status line in the dual layout, above the action bar in the single one),
  `pathRowEnd(panel, tabId)` (the end of a tab's path row, ui-kit `PathBar` `end`),
  `placesSection` (a section of the places view after the roots), `folderGroups()` (groups of the
  folder picker), `overlay()` (menus and dialogs the module has open; while one is open an
  upload's question waits, `Modules.overlayOpen`), `jobDetail({ job, formats, now })` (a part of
  a job row's second line in the jobs list, after the state; `Modules.jobDetails`), `jobsHeading()`
  (controls on the jobs list's heading row, before the layout's pin; `JobsModel.headingEnd`),
  `listGesture` (`move(state)` and `end(kind)`: the finger's gestures on the shown list of the
  single layout's pages, `useTouchGestures` `onGesture`/`onEnd`; `Modules.listGesture` hands them
  to every module), `listOverlay({ fetching })` (drawn over the shown list without moving it),
  `fileTypesSection()` (a read-only section of the "File types" page after the file types; folder
  download lists its formats there, `DownloadFormatsCard`), `pluginsTab(page)` (a tab of the plugins page beside "Installed"; without one
  the page has no tabs), `pluginsHeading(page)` (above the installed plugins) and `installedPlugin({ ...page, plugin })` (in the
  entry of an installed plugin), where `page` has the plugins, the formatters, `onStaged`, which hands a staged package to the page's
  confirmation, and `onFirst`, which names the plugins to list first (`orderedPlugins`; taken once for each reading of an index), `rowDecorator(props)` (a component
  every file list renders with its rows, the blocks in view and the module's settings; it
  draws nothing and reports through the bound `report` what to draw in place of rows' icons, ui-kit
  `FileListRow.leading`, the first module's decoration of a row wins; `Modules.rowDecorators`,
  given to the lists by `RowDecorationsProvider` and read by `useRowDecorations`), `start()` (run once the shell is up
  and the host's services are bound, each time the shell mounts) and strings merged into the i18n
  dictionary
  (`withModuleStrings`). A module reaches the shell through its `ModuleHost` (`store`, `run`,
  `focusList`, `rowsOf` and `input` (for the module's web-core rules), `t`, `commandState`, `notify` (with an optional action, a button on the message
  that runs a command by id: Undo), `newId`, `userData`: its per-user data in the store,
  ADR-0032; `client`: the core's API, `jobs`: the user's jobs as the shell knows them,
  `reloadJobs`: read them again, `plugins`, `download`, `sharedFiles`: `Platform.sharedFiles`,
  `pickFolder`: the core's folder picker, `isWritable`: by the roots known now, `upload`: the
  core's upload path with its question about existing names). A module shows a command as an
  item through `commandItem` and `commandChoiceAction` (`apps/web/src/modules/command-items.ts`),
  which take the icon and whether it can run from `commandState` (B3, `command-items.test.ts`).
- dependency-cruiser enforces it: outside `modules/<name>/` a module is imported only through its
  `index.ts` (`module-entry-only`), and modules reach each other only through their entries
  (`modules-isolated`). `pnpm check:module-removal <name>` (`tooling/check/module-removal.mjs`)
  copies the tree to `.test-tmp/`, deletes the module's folders, its registry lines and its e2e
  specs (`e2e/*-<name>.spec.ts`, also in `e2e/electron/`) and page objects (`e2e/pages/<name>-*.ts`), generates what
  Rust has from the contracts (`pnpm gen:rust-contracts`), and runs the type
  build, the dependency rules and the unit and web suites on the rest. Of a module with a part in the core it also deletes the crate, its
  lines and its conformance cases (`cases/<name>*.ts`, `harness/<name>*.ts`), and runs clippy and the tests of the whole Rust workspace.
- No file outside a module names its commands: `tooling/architecture/src/module-leaks.test.ts`
  takes the module folders from both registries and the command ids from the web-core modules,
  and fails on a string literal in any other source, test or e2e file that is such an id or starts
  with a namespace only modules use (`tabSet.`). A core table keyed by a module's namespace is the
  same leak: a module's command declares what the core needs (`Command.shortcutGroup` for the
  keyboard shortcuts page), and core tests use neutral ids.
- Type to filter (`filter`): web-core `modules/filter/` holds the per-tab filter state (`TabFilter`,
  ended by `reconcileFilters` when the tab's folder changes), `filterNarrowing`, the name matcher
  `name-match.ts`, the commands `filter.open` and `filter.close` (default key Escape, enabled while the active tab
  has a filter), what Enter does in the input (`filterEnter`) and the Filter entry after Sort;
  apps/web `modules/filter/` holds `FilterRuntime` (the state, the input's focus requests) and
  `FilterFooter` (ui-kit `SearchField`). The server's half is not a module: the optional `filter`
  of `GET /fs/list` (API 2.3.0), applied by `ListDirectory` with the domain's `name_filter.rs` before
  paging. The two matchers share no code; their specification is one list,
  `rust/vectors/name-filter.json`, that both sides' tests run; web-core has it as
  `name-filter.vectors.ts`, kept equal by `tooling/architecture/src/name-filter-vectors.test.ts`. The client filters what it holds and asks
  the core (a separate query key under the listing's, so live events refresh it) only while a
  tab's whole listing has not arrived.
- Bookmarks (`bookmarks`): contracts `modules/bookmarks/` declares the list (`BOOKMARKS_DATA`, a
  `document` of at most 1000 bookmarks, schema version 2); web-core `modules/bookmarks/` holds the
  list operations (`bookmarkMovedTo` for a drop), the hotlist items (`hotlistItems`), the commands
  (`bookmarkCommands`: add, remove, open, remove a row, the hotlist on Ctrl+D) and the tab menu entries after "Set as
  home"; apps/web `modules/bookmarks/` holds `BookmarksRuntime` (the list through
  `host.userData.document`, the open hotlist), the bookmark button of each path row, the hotlist
  menu, the bookmarks section of the places view and the bookmarks group of the folder picker. The
  places view itself (the roots and the modules' sections; `places.show`, Alt+B, a dialog or
  the single layout's places drawer) is core.
- Saved tab sets (`tab-sets`): contracts `modules/tab-sets/` declares them (`TAB_SETS_DATA`, a
  `collection` of at most 200 sets of a name and both panels' folders, schema version 3); web-core
  `modules/tab-sets/` holds the set content (`tabSetOf`, `openTabSet`, `addTabSet`), the rows
  (`tabSetRows`, `TAB_SET_ROW_ACTION`: a set's name opens it, its trailing "+" adds its tabs), the
  commands (`tabSetCommands`: save, `tabSet.choose` ("Tab sets…"), open the set named by
  `targetItem` in place of the unlocked tabs, add its tabs skipping folders open in the panel, and
  `tabSet.undo`, which restores the tabs before the last opening once) and the tab menu entries
  "Save tab set" after "Set as home" and "Tab sets…" after it; apps/web `modules/tab-sets/` holds
  `TabSetsRuntime` (the sets through `host.userData.collection`, new ids from `host.newId`), the
  name dialog and the menu of the sets (overlays, the ui-kit `Menu` with a `MenuItem.action` per
  row), the section of the places view (a `ChoiceList` with the same rows), one folder picker group
  per set and the messages after opening (with the Undo action) or adding a set.
- Plugin repositories (`plugin-repositories`, ADR-0047): web-core `modules/plugin-repositories/` holds what a repository's plugin offers
  (`availablePlugins`: install, update, or replace one from elsewhere), what it says about an installed one (`installedOrigin`), the
  versions to choose from (`versionChoices`) and the texts of problems; apps/web `modules/plugin-repositories/` holds the tab
  "Available", the check for updates and the update in an installed plugin's entry. Its routes and wire types are in contracts
  `modules/plugin-repositories/`, its part of the core is the crate `rust/modules/plugin-repositories/` (below).
- Job times (`job-times`): web-core `modules/job-times/` holds `jobTime` (when a job ran: ended,
  started or created, owner decision 2026-12-21); apps/web `modules/job-times/` adds it to each
  job row's second line through `jobDetail`, written short by `Formatters.shortDate`.
- Clear finished (`clear-finished`): web-core `modules/clear-finished/` holds `canClear` and the
  command `jobs.clearFinished` (enabled while a done or cancelled job is listed); apps/web
  `modules/clear-finished/` holds `ClearFinishedRuntime` (calls the core's `clearFinishedJobs`
  through `host.client`, then `host.reloadJobs`; a failure goes to the status line) and the button
  on the jobs list's heading row (`jobsHeading`).
- Pull to refresh (`pull-to-refresh`, brief 11.7 item 10): web-core `modules/pull-to-refresh/`
  holds `pull-progress.ts` (the spinner's offset, rotation and phase); apps/web
  `modules/pull-to-refresh/` holds `PullFeed` (the shown list's gestures through `listGesture`,
  turned into the pull), `PullOverlay` (ui-kit `PullIndicator` through `listOverlay`) and
  `usePullToRefresh` (spins from release until the listing request has run, then runs the core's
  `view.refresh`). The gesture tracker's classification of a pull at a list's top (`pullState`,
  the end `refresh`) stays core.
- Edge swipe (`edge-swipe`, owner decisions 2026-12-21 and 2026-12-22): web-core
  `modules/edge-swipe/` holds `edgeDrawerSwipe` (a swipe to the right from the left edge zone
  pulls in the places drawer over any tab), its `drawerSwipe`; the app half only registers it.
  The drawer, its gesture logic (`swipeOpensDrawer`, which also opens it from the first tab) and
  the tracker's left edge zone (`fromLeftEdge`) stay core, so with the module off the first tab
  still opens the drawer.
- Retry (`retry`): web-core `modules/retry/` holds `canRetry`, `retryApplies` (an interrupted job
  that can resume, or a failed plan not retried yet), the command `job.retry` and its job action
  (`lead`: the danger glyph `retry`; `card`); apps/web `modules/retry/` holds `RetryRuntime`
  (`resumeJob` for an interrupted job, else `retryJob`, through `host.client`, then
  `host.reloadJobs`; a failure goes to the status line). The core's `JobActionKind` has no `retry`
  any more.
- Folder download (`folder-download`, ADR-0033): contracts `modules/folder-download/` declares
  the default format (`FOLDER_DOWNLOAD_DATA`, a `document` `{ defaultFormat }`, schema version 1);
  web-core `modules/folder-download/` holds `downloadFormats` (the enabled plugins' download roles,
  the user's choice first, then third-party before built-in, plugin id, declaration order),
  `downloadSources` (a folder or several items of the menu's scope) and the commands
  `entry.downloadItems` ("Download") and `entry.downloadAs` ("Download as…", two or more formats),
  placed after the core's Download in the file menu and the selection list of the action bar and
  listed only while they apply; apps/web `modules/folder-download/` holds `FolderDownloadRuntime`
  (creates the job through `host.client.createDownloadJob`, then `host.download` of its
  `downloadJobUrl`; the formats from `host.plugins`) and the "Download as…" dialog (an overlay with
  "Always use"). The download jobs, their routes and the plugin role are core.
- Share target (`share-target`, OQ-9 option A): web-core `modules/share-target/` holds the
  manifest's `share_target` (its `webManifest`: a multipart POST of `files` to `/share-target`) and
  `handleShare` (take the share's files, ask for a folder, upload, then discard; kept when the
  upload cannot start); apps/web `modules/share-target/` holds `ShareTargetRuntime`, run by `start`
  once per page load: when the app was opened for a share (`host.sharedFiles.pendingShare()`), the
  folder picker (`host.pickFolder`, only `host.isWritable` folders) asks where the files go and
  `host.upload` uploads them. The port `SharedFilesSource` (`Platform.sharedFiles`), its browser
  adapter and the service worker's share route are core; the worker is built with the share route
  of the generated manifest, so without the module the phone no longer offers fdash as a share
  target and the worker receives nothing (see [PWA](pwa.md)).
- Command categories (`command-categories`): assigns plugin commands to groups through
  `pluginCommandGroups` (see [Command categories](plugin-commands.md)); its app half holds only the
  well-known titles.

## The core's part of a module

A module with more in the core than a use case option is a crate `rust/modules/<name>/` (ADR-0056). The first is
`fdash-plugin-repositories`.

| Inside    | What                                                                                | May use                                                  |
| --------- | ----------------------------------------------------------------------------------- | -------------------------------------------------------- |
| `rules/`  | Rules, use cases and the ports they need. No I/O.                                   | `fdash-domain`, `fdash-application`, `fdash-json`        |
| `wire.rs` | What maps between rules and wire types for both `api/` and `io/`                    | `rules/`, `fdash-contracts`, `fdash-core-api`            |
| `api/`    | One handler for each route, and the mapping of its DTOs                             | `rules/`, `wire.rs`, `fdash-contracts`, `fdash-core-api` |
| `io/`     | The implementations of the ports, its state file, what runs in a process of its own | `rules/`, `wire.rs`, `fdash-adapters`, `fdash-os`        |
| `worker/` | What runs in a job's process (no module has one yet)                                | `rules/`, `wire.rs`, `io/`                               |
| `lib.rs`  | `pub static MODULE`, the only public item                                           | everything above                                         |

- **What it gives the core** is a `CoreModule` (`fdash-core-api` `modules.rs`): its name, `connect`, which takes the `ModuleParts` of the
  start (state folder, executable, launcher, clock, access, plugins) and answers its routes, and optionally a `ModuleProcess`, an argument with
  which the executable runs code of the module instead of the server.
- **Wired in** with one entry in `MODULES` (`server/src/modules.rs`), a line in `rust/Cargo.toml` and in `server/Cargo.toml`, and one in
  `RUST_MODULES` (`tooling/architecture/src/rust-workspace.ts`) that names the third-party crates it may use. Nothing else in `rust/crates/` names it.
- **Contracts** are in `packages/contracts/src/modules/<name>/`; its routes join the API in `MODULE_ROUTES` (`modules/registry.ts`).
- **State:** a file of its own through `StateDocument` (`fdash-adapters` `server/`), with a version and migrations as every other.
- **Checked by:** `rust-workspace.test.ts` (only the server depends on modules, and they not on each other), `rust-layers.test.ts` (the table above,
  each forbidden pair proven), `every_route_is_served_once` in `server/src/modules.rs`, and a test in the module that runs
  `route_problems` over its routes: under a deny-all policy each is refused and touches nothing, and with an allowing one each works.
