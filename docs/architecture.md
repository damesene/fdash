# Architecture

Living overview of fdash, kept in sync with the code. Update it in the same change that alters the
architecture. The target design is `brief.md`; this file describes what exists.

## Current state (M6: hardening and release)

All packages of brief section 4 exist with a public API. Working end to end: configuration, the roots
overview through every layer (web UI, `CoreClient`, HTTP, `ListRoots`, `RootRegistry`), the worker
protocol skeleton, and probes for processes, `node:sqlite` and the permission model. The owner's
additions of 2026-12-19 are in place as contracts, ports and tested core logic: structured paths
(ADR-0004), `MessageTransport` with binary streams (ADR-0014), versions and the event envelope
(ADR-0015), `AccessPolicy` (ADR-0016), idempotency (ADR-0017), versioned stored formats (ADR-0018),
revisions (ADR-0019) and the plugin handshake (ADR-0020).

M1 adds the read path: `LocalVfsProvider` (byte-exact names, real-path containment on every call,
lazy reads that reopen and verify the checked file), case sensitivity probed inside each root,
read use cases (`GetRoot`, `ListDirectory`, `StatEntry`, `ReadContent`) on `RootResolver` with
access checks, HTTP routes for listings, metadata and streamed content (`Range`, `HEAD`, sandbox
CSP), a global CSRF and `Origin` check before routing, and strict query decoding.

M2 adds the read-only desktop UI: two panels with tabs, keyboard-first browsing through the keymap
and commands of `web-core`, a virtualised listbox per panel, breadcrumbs and a typed path, quick
search, downloads, and personal settings stored per user as a versioned JSON file with revisions
(`If-Match`).

M3 adds plans and background jobs: every change is a validated `Plan` run by the `JobCoordinator`
in worker processes, with progress and questions over the WebSocket. M4 adds the mobile layout, the
clipboard, the PWA and addresses in the browser history. M5 adds plugins: the manifest, plugin
hosts and sandboxes, the runtime interface in WIT, tasks, mounted roots and plugin operations,
install with a controlled restart, plugin pages and viewers in sandboxed frames, settings, forms,
columns and WebAssembly plugins (the sections below). M6 (hardening and release) adds the
release workflow, renditions phase 1 and the desktop app ("Desktop app" below).

## Features are modules

Optional features (the first is type to filter, owner decision 2026-12-21) are modules that can be
switched off or removed without touching the rest (AGENTS.md "Features are modules"):

| Side      | Folder                                                                                                                  | Wired in at                                                                               |
| --------- | ----------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| web-core  | `packages/web-core/src/modules/<name>/` (pure state, commands, contributions)                                           | `modules/registry.ts` (`MODULE_REGISTRY`, with the `enabled` flag) and `modules/index.ts` |
| apps/web  | `apps/web/src/modules/<name>/` (the `WebModule`: strings and an instance with commands, state and UI)                   | `modules/registry.ts` (`WEB_MODULES`)                                                     |
| contracts | `packages/contracts/src/modules/<name>/` (its `defineUserData` declaration; only a module with per-user data, ADR-0032) | `modules/registry.ts` (`USER_DATA_REGISTRY`) and `modules/index.ts`                       |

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
  to the previous tab, read by `swipeOpensDrawer`), settings of this device (`deviceSettings`:
  on/off choices with a default and a label key, `ComposedModules.deviceSettings`; the settings
  dialog lists them among the device's settings, stored as `DeviceSettings.modules`
  `<module id>.<key>` only once changed, read through `moduleSetting`; values of a module that is
  switched off or removed stay untouched), members of the web app manifest (`webManifest`, merged in module order into
  `ComposedModules.webManifest` and read when the app is built, see "PWA") and a command factory. A command on one of a module's own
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
  download lists its formats there, `DownloadFormatsCard`), `rowDecorator(props)` (a component
  every file list renders with its rows, the blocks in view and the module's device settings; it
  draws nothing and reports through the bound `report` what to draw in place of rows' icons, ui-kit
  `FileListRow.leading`, the first module's decoration of a row wins; `Modules.rowDecorators`,
  given to the lists by `RowDecorationsProvider` and read by `useRowDecorations`), `start()` (run once the shell is up
  and the host's services are bound, each time the shell mounts) and strings merged into the i18n
  dictionary
  (`withModuleStrings`). A module reaches the shell through its `ModuleHost` (`store`, `run`,
  `focusList`, `t`, `commandState`, `notify` (with an optional action, a button on the message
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
  specs (`e2e/*-<name>.spec.ts`) and page objects (`e2e/pages/<name>-*.ts`), and runs the type
  build, the dependency rules and the unit and web suites on the rest.
- No file outside a module names its commands: `tooling/architecture/src/module-leaks.test.ts`
  takes the module folders from both registries and the command ids from the web-core modules,
  and fails on a string literal in any other source, test or e2e file that is such an id or starts
  with a namespace only modules use (`tabSet.`). A core table keyed by a module's namespace is the
  same leak: a module's command declares what the core needs (`Command.shortcutGroup` for the
  keyboard shortcuts page), and core tests use neutral ids.
- Type to filter (`filter`): web-core `modules/filter/` holds the per-tab filter state (`TabFilter`,
  ended by `reconcileFilters` when the tab's folder changes), `filterNarrowing`, the name matcher
  `name-match.ts`, the commands `filter.open` and `filter.close` and the Filter entry after Sort;
  apps/web `modules/filter/` holds `FilterRuntime` (the state, the input's focus requests) and
  `FilterFooter` (ui-kit `SearchField`). The server's half is not a module: the optional `filter`
  of `GET /fs/list` (API 2.3.0), applied by `listDirectory` with domain `matchesNameFilter` before
  paging. The two matchers share no code; their specification is one vectors file
  (`name-filter.vectors.ts`) that both sides' tests run, kept identical by
  `tooling/architecture/src/name-filter-vectors.test.ts`. The client filters what it holds and asks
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
  target and the worker receives nothing (see "PWA").
- Command categories (`command-categories`): assigns plugin commands to groups through
  `pluginCommandGroups` (see "Command categories" under plugins); its app half holds only the
  well-known titles.

## Processes

```
browser ──HTTP /api/v1──▶ server (apps/server)        one process, the only writer of SQLite and JSON state
                            │  createCore()  ◀── ports, wired in main.ts (composition root)
                            │  createCoreApi() (packages/core-api): validation, identity, DTOs, errors
                            │  Fastify transport (thin): headers, CSRF, statuses, streams, WebSocket
                            ├─MessageTransport──▶ worker (apps/worker)        one per running job (M3)
                            │                       └─MessageTransport──▶ plugin sandbox  only when the plan needs plugin code (M5)
                            └─MessageTransport──▶ plugin host (apps/plugin-host) one per plugin, --permission (M5)
```

- The desktop app runs the same core in an Electron utility process and talks to it over IPC
  instead of HTTP ("Desktop app" below). Its links (main process, core utility process, windows)
  are Electron message ports behind `ChannelPort`, the one decided exception to the next point
  (C-135, ADR-0014 amendment); the core's own children (workers, plugin hosts) still use
  `MessageTransport` exactly as in the server.
- Every process link of the server's core is a `MessageTransport` (ADR-0014): zod-validated JSON messages over fork IPC
  (`serialization: "json"`) plus raw binary streams on two extra pipes (fd 4 parent to child, fd 5
  child to parent), framed as "Binary stream framing" below describes. `StreamTransport` implements
  it on both sides; the child connects with `connectToParent`. An architecture test
  (`ipc-boundary.test.ts`) forbids direct `process.send` and similar elsewhere, and Electron IPC
  (`ipcMain`, `ipcRenderer`, `parentPort`, `utilityProcess`, `MessageChannelMain`) outside the
  desktop files that implement `ChannelPort`.
- Children are started by `ForkProcessLauncher`: own process group on POSIX, killed with
  `kill(-pid)`, explicit environment. `ManagedProcess` is a `MessageTransport` plus `pid`, `onExit`
  and `kill`. A worker exits when its link disconnects (ADR-0002).
- Plugin hosts and plugin sandboxes run under the Node permission model (ADR-0003, ADR-0013). File
  content never goes through JSON messages: on-disk copies happen inside the worker, downloads and
  uploads stream over HTTP, plugin pages use capability URLs.
- `writeFile` content (P-13): plan DTOs (`PlanSchema`, so `GET /plans/:id`, plugin command
  previews, `JobDto.plan`, every `job.updated` event and the worker's `start`) carry only `size` and
  `sha256` (API 5.0, `job.updated` v6). `SupervisedWorker` opens one binary stream per `writeFile`
  operation (`WriteFileContentStreams`), names them in `start` (`writeFileStreams`, worker protocol
  6) and writes the bytes right after it; the worker (`receiveWriteFileContents`) waits for them,
  and `planFromDto` checks size and digest before anything runs. The digest is computed once per
  content (`writeFileDigest`). The stored `plan_json` column keeps the content, so an interrupted
  job resumes. `plans.maxWriteFileKilobytes` is at most 1024, since a plugin's plan reaches the core
  in a JSON message.

### Binary stream framing (G16)

The byte format of every process link (server and worker, worker and plugin sandbox, server and
plugin host) is defined once, in `@fdash-app/contracts` `ipc/framing.ts`, with its tests
(`framing.test.ts`); `StreamTransport` uses it on both sides and has no format of its own. A peer
in another language implements that module's rules:

- Frames `[u32 streamId][u32 length][length bytes]`, big endian (`FRAME_HEADER_BYTES` 8). Length 1
  to `MAX_FRAME_PAYLOAD` (1 MiB) carries payload, `FRAME_END` (0) ends the stream, `FRAME_ABORT`
  (0xFFFFFFFF) fails it; any other length, or stream id 0, is a protocol error that closes the link
  (`FrameDecoder` reports it through `FrameSink.invalid`).
- Ids per direction, 1 to `MAX_STREAM_ID` and wrapping to 1 (`nextStreamId`); the first frame of
  an id opens the stream at the receiver.
- A JSON message announces a stream by id, but the channels are independent: a receiver accepts the
  announcement before or after the first frame. Writes are split into frames of at most 1 MiB so
  streams interleave; a receiver pauses the pipe above `MAX_BUFFERED_BYTES` (8 MiB) and must
  consume or cancel every stream.
- Cancel is local (the receiver drops the bytes); the protocol on the JSON channel tells the sender
  to stop. An abort carries no reason on the byte pipe; a reason travels as a JSON message.
- The JSON channel and the byte pipe are independent, so a peer that writes its last frames and
  exits may have its JSON side reported gone first. `StreamTransport` then sends nothing more but
  keeps reading: the link ends when the incoming pipe ends (or 5 s later, when an unread stream holds
  it paused), and every stream whose frames arrived still completes. A worker's download file is
  the case that showed it (a finished file failed as cancelled under load).
- The decoder hands payloads on as views of the pipe's chunks (no copy); only a header split across
  chunks is copied. A sender writes a frame's header and payload in one vectored write (`cork`).
  The child reads its incoming pipe (a Unix socket pair on Linux) with `PipeReadStream`: thread pool
  reads, as a file stream does, since a socket on the descriptor needs `--allow-net`, but each read
  goes into the free part of a shared 2 MiB slab and the next read starts before a chunk is handed
  on. `stream-transport.perf.test.ts` holds 1 GiB in each direction to 1.5 times a bare pipe
  (measured 1.0 to 1.1, docs/progress/m6-performance.md).

## Packages and dependencies

Dependencies point inwards and are enforced by dependency-cruiser (`tooling/architecture`), with one
generated violation test per forbidden pair or category.

| Package                           | Contains today                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `domain`                          | `Result`, `DomainError` codes, ids, `EntryName` (surrogate escape for invalid UTF-8), structured `VfsPath` with text form and `RootKey` (also in nested mounted roots), mount helpers (`mount.ts`), case-aware `pathKey` and `pathContains`, partial file names, `Root`, `Entry`, `Operation`, `Plan`, `PlanBuilder`, `PlanValidator`, `Job` and its state machine, `StepRef`, identity                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `application`                     | All ports (`src/ports/`, TSDoc with promises, errors and invariants, including `ApplicationLifecycle`, `PluginPackageManager`, `PluginHostPool`, `AccessPolicy`, `MessageTransport`), `createUseCases` with `ListRoots`, clipboard drafts (`use-cases/drafts.ts`: create, add, paste; a copy draft pastes as a new job each time, a cut draft becomes the job of its first paste), jobs that wait for Start (`use-cases/start-draft.ts`, `template-drafts.ts`; ADR-0027), the per-user data store of feature modules (`use-cases/user-data-store.ts`, announced as `userData.changed`), the `JobCoordinator` (all job status changes, including submission, drafts, resume and removal; pure rules in `jobs/job-rules.ts`; upload jobs, which have no worker, through `jobs/upload-jobs.ts` behind the `UploadScheduler` port, ADR-0029), upload use cases (`use-cases/create-upload-job.ts`, `send-upload-file.ts`), `Maintenance` (plan sweep, job pruning and failing stalled uploads), `IdempotencyCache`, `Revisioned` user data, the restart state model (`restart.ts`), the mount lifetime model and `RootResolver` (`mounts/`), provider detection, settings, job and plugin types; `testing` entry with in-memory fakes (VFS, root registry, repositories, plan store, worker pool, clock, ids, logger, identity, access policy, transport pair)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `contracts`                       | zod schemas (all convertible to JSON Schema, tested): structured paths and their text form, versions (`versioning.ts`), common types and error codes, entries, plans, jobs, settings, restart state (`system.ts`), HTTP route table (`routes`) (per-route body limit for plan and draft routes), WebSocket messages (including `job.removed`, `userData.changed`), the per-user data store (`defineUserData`, `modules/<name>/` declarations in `USER_DATA_REGISTRY`), worker protocol, `fdash.yaml`; plugin manifest, handshake and capabilities, RPC, runtime interfaces, per-method iframe RPC (`FRAME_RPC`) and plugin DTOs as M5 drafts                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `adapters-node`                   | `loadConfig` (yaml plus `FDASH_*` overrides), `PinoLogger`, `SystemClock`, `UuidV7IdGenerator`, `SingleUserIdentityProvider`, `InProcessEventBus`, `LocalRootRegistry` with `LocalVfsProvider` (reads, and changes through `LocalMutations`; writable roots are probed for case, symlinks and modes at startup; moves between roots on one device are one rename), `ForkProcessLauncher`, `StreamTransport` and `connectToParent` (closing waits until queued messages are written), `ForkWorkerPool` (one worker per job; `SupervisedWorker`: heartbeat interval derived from the timeout, cancel escalation, partial files tracked per step and removed when a worker ends unfinished, completed steps paged on request, incompatible protocol reported as `UNSUPPORTED`; startup: orphans found through `/proc/<pid>/cmdline` and the `--fdash-job=<id>` marker are killed, partial files of interrupted jobs are removed by a `cleanup` worker in the background, and a resumed job waits for it through `GatedWorker`), plan and job event DTO mappers (`wire/`), `AllowAllAccessPolicy`, path DTO mapping (`wire/path-dto.ts`), `defineVersionedFormat`, per-user JSON state files through `PerUserJsonFile` (`JsonUserSettingsRepository`: `users/<userId>/settings.json`), `JsonUserDataStore` (`users/<userId>/<key>.json`), `ProcessExitLifecycle` (restart is exit code 75); the `./server` entry (`SqliteDatabase`, `SqliteJobRepository` with numbered schema migrations, `MemoryPlanStore`) is importable only by `apps/server` (rule `single-writer`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `job-runtime`                     | `WorkerRuntime` over `MessageTransport`: ready, validation, heartbeat, exit on disconnect, steps in batches, questions and answers, cancel; `executePlan` on the `RootRegistry` and `VfsProvider` ports: scan phase, free-space check, copy and move (partial files, merge into folders, one rename on one device, copy-verify-delete across devices), delete, mkdir, rename, writeFile, conflict policies, resume by step ref; completed steps arrive page by page before execution; a `cleanup` job removes partial files of interrupted jobs. Plugin tasks, plugin operations and paths inside archives answer `UNSUPPORTED` until M5                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `plugin-sdk`                      | `server` entry (`definePlugin`, `actions`, the plugin runtime interface types generated from the WIT, ADR-0023), `web` entry (`connect` for iframe pages) and `testing` entry (`createPluginHarness`: a plugin's server module against an in-memory fdash with fake files, key-value store, settings, HTTP, streams and a message log), with the API version (M5)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `web-core`                        | Pure frontend logic: `workspace/` (`workspace-state.ts`: state, actions and constructors, `folderOf(tab)`, the only way code outside the model reads a tab's folder (ADR-0038 step 1); `workspace.ts`: the reducer; `tab-move.ts`: moving and copying a tab to a `TabSlot`, what a tab drop does, the slot under a pointer and the insertion marker; `workspace-layout.ts`: the workspace stored per device across reloads through the `WorkspaceLayoutStore` port, versioned with migration steps that must raise the version; a panel holds at most `MAX_TABS_PER_PANEL` tabs (`canOpenTab`); panels, tabs with history, cursor, selection, sort, view options, locks), `listing/` (rows of entries or roots, sorting, cursor moves, ranges, `narrowing.ts` (`ListingNarrowing`: a module narrows a tab's view, `narrowView` keeps the parent row, `narrowingChange` unmarks hidden rows and moves a hidden cursor); `withParentRow` puts a folder's parent row `..` (`kind: "parent"`, name `PARENT_ROW_NAME` from `parent-row-name.ts`, which no entry can have) first, `cursorIndex` starts a folder's cursor on its first entry, `itemCount` counts the items without it; ranges skip it, a narrowing keeps it, and the workspace reducer drops it from every `select`, so no way of marking reaches it; `actionItems` (commands) and `selectionInfo` never return it), `keymap/` (canonical chords on physical keys, defaults, overrides, conflicts; `reserved-chords.ts`: chords the browser keeps; `shortcut-editor.ts`, `shortcut-groups.ts`, `shortcut-sections.ts`: the keyboard shortcuts page's model: recording, conflicts answered with replace or cancel, reserved chords refused, reset, the overrides to store, groups (a command's declared `shortcutGroup`, else its namespace; a module's command declares its own) and search), `commands/` (registry, `command-icons.ts` (`COMMAND_ICONS`: the icon names by meaning that commands carry as `icon` next to `titleKey`, the generic icon for a command without one; ui-kit `Icon` maps each name to its picture and apps/web `ui/command-icon.ts` checks the pairing at compile and run time; bars and every menu read the icon from the command, `menuEntries` carries it), browse commands and file commands that request copy, move, rename, new folder, delete and upload (F5 and F6 ask with the folder picker where no target shows); `action-bar.ts` splits the mode's list into the bottom action bar's icons and More by the bar's slots, and keeps the Sort and Selection menus; `action-bar-order.ts` holds the user-ordered lists per mode: defaults, decoding the stored `actionBar` setting (unknown ids dropped, new commands appended, plugin command ids kept), encoding (the default order stored empty), reordering, the split by slots and `moreStartsAt`, where the settings page draws the marker between icons and More; `action-bar-plugins.ts`: plugin commands the user adds to a list and removes (offered by `plugins/pluginBarCommandIds`: placement `contextMenu` or `toolbar`), hidden but kept in place while their plugin is disabled; on the bar a plugin command shows only where it can run (`plugin-command-id.ts`: `pluginCommandId`, `isPluginCommandId`)), `layout/` (layout policy with hysteresis 860/900/940 px and overrides, input policy, `DeviceSettings` with its versioned stored form, kept through the `DeviceSettingsStore` port; version 3 adds `mouseSelection` and `split`, version 5 `rightButton`), `settings/` (`setting-field.ts`: a setting the settings dialog edits as data, a choice with its options or a toggle; `USER_SETTING_FIELDS`, and `DEVICE_SETTING_FIELDS` in `layout/device-settings.ts`; the dialog draws them and the device settings decoder reads stored choices by them), `gestures/` (thresholds of brief 11.7 and a pure gesture tracker: right edge exclusion, the left edge zone (`fromLeftEdge`), direction lock, long-press with slop, drag, pull to refresh, `canSwipeTabs`; `page-turn.ts` `pageAfterSwipe` with the page-turn thresholds; `drawer-swipe.ts`: the places drawer of the single layout, `swipeOpensDrawer` (a swipe to the right on the first tab, or one a module's `drawerSwipe` claims, the `edge-swipe` module's from any tab), `drawerShown` (the drawer follows the finger) and `drawerOpenAfterSwipe` (open or closed by the pager's thresholds)), `targets/` (`resolveTransferTarget`: the other panel's active tab in the dual layout, "ask" in the single layout or when the other side shows no folder; `isWritableLocation`; `drag-drop.ts`: when a drag may start, its payload and the `DropTarget` kinds (tab, panel, row); `drop-verdict.ts`: `dropVerdict` (the folder a drop target stands for: a folder row or the parent row, found by name, else the panel's or the tab's folder; nothing on a panel showing the roots overview, its rows included; copy or, with Shift on the mouse, move; whether the items may move; what to highlight; refusals: no folder, the same folder, a dragged folder or its subfolder, read-only, a move out of a read-only folder) and `uploadDropVerdict` for files from the computer; `drop-outcome.ts`: `dropOutcome`, what a drop does: a mouse transfers at once, a finger is asked with the preferred choice (the last one, copy when moving is not offered) unless the device setting "Drop on touch" says always copy or always move, a refusal does nothing; `dragImageMode`; `dropChoices`, the drop menu's entries; `spring-load.ts`: `springLoad`, the spring-loaded tab switch of a touch drag as a pure state machine fed with the time (`SPRING_LOAD_MS` in `gestures/gesture-constants.ts`); `drag-drop.ts` `scrollsAtEdges`: a touch drag scrolls the list under it near its edges), `clipboard/` (drafts read from the job list, New or Add choice, `CLIPBOARD_COMMANDS` calling the `ClipboardActions` interface the app wires to the core; a draft card's buttons `DRAFT_CARD_COMMAND_IDS` run on `targetJobId`), `workspace/single-layout.ts` (one tab strip for both panels, the tabs' pages with the phantom New tab page, pages to render, snapping; the places view is a drawer over the pages, not a page, owner decision 2026-12-22), `listing/pointer-policy.ts` (the mouse, owner decision 2026-12-20: `MouseSettings` with `MouseSelection` "totalCommander" or "standard" and `RightButton` "marks" or "menu" (owner decision 2026-12-21: which of a plain and a Ctrl+right press marks and which opens the file menu at once; Total Commander mode only), pointer presses, moves, a hold tick and releases in, intents out: workspace actions, the file menu at a point with its `MenuScope`, `entry.openInNewTab`), `layout/split.ts` (the panel splitter's ratio: bounds from the minimum panel width, pixels to ratio with a snap to 50, key steps of 5 %, the "60 : 40" label), `listing/touch-interaction.ts` (icon taps toggle, other taps open, long-press selects or extends; selection mode is a non-empty selection; `backEndsSelection`), `listing/file-type.ts` (`entryIcon`: the generic icons only, by kind; formats are plugin file types, `plugins/file-types.ts` `rowIcon`), `listing/selection-info.ts` (`selectionInfo` for Properties), ``status/`(the status line's message: what shows, for how long, standing messages, and the commands that open or dismiss an error),`jobs/`(the job list kept current by events,`job.removed`included;`job-questions.ts`picks the conflict question and job endings to announce;`job-commands.ts` `JOB_COMMANDS`with the card commands`JOB_CARD_COMMAND_IDS`; `job-cards.ts`: the outcome cards of the desktop's corner (owner decisions 2026-12-21: no cards for drafts or jobs that run, which the jobs row shows, nor for done or cancelled jobs, whose chips linger): a failure or a plugin task's report or plan, from when it ends while the app watches until dismissed, a retried failure goes, "+N more" beyond `MAX_JOB_CARDS`; it also notes when a job ended (`endedAt`, time passed in), and `jobsSummary`counts running jobs and drafts waiting to be pasted apart;`job-linger.ts`: `lingeringJobs`and`nextLingerChange`(a job that ended well keeps its chip for`JOB_CHIP_LINGER_MS`); `job-tiles.ts`: a job as a tile (kind, progress, glyph commands) for its chip and its row; `jobs-bar.ts`: `jobsBarItems`(the chips: jobs not finished and the lingering ones, newest first) and`jobsBarAllItem`(All jobs and its counts);`jobs-panel-list.ts`: `jobsPanelList`(pending, then finished)),`commands/bar-items.ts` (`functionKeyItems`: the command ids and labels the function-key bar shows; the header has no commands of its own, its app menu is the command menu `app`), `commands/shell-commands.ts` (`places.show`, `settings.open`, `app.about`), `commands/tab-commands.ts`(tab and path bar menus: close others, duplicate, set as home, copy path; modules add entries),`user-data/`(the client of the per-user data store),`names/edited-name.ts`(editing names reversibly),`errors/error-reason.ts`(error code to show),`commands/menus.ts`(from a menu state: the action bar items, built on`action-bar.ts`, the command ids the file context, tab, path, app (the logo in the header: `APP_MENU_COMMAND_IDS`, Upload, Settings and About), More, Sort and Selection menus list, and `menuEntries`with whether each can run and its shortcut hint from the keymap),`navigation/`(folder addresses`/?path=...`, the navigation timeline, `NavigationController`; see "Addresses and browser history"), `ports/` (`CoreClient`, `NavigationHistory`, `Platform`with`vibrate`, `coarsePointer`, `onCoarsePointerChange`, `history`, `copyText`, `now`(the UI's clock) and`newId`(a random version 4 UUID),`DeviceSettingsStore`, `WorkspaceLayoutStore`), `sync/`(version check, event sequence);`ids/` (`formatUuidV4`: 16 random bytes as a version 4 UUID, pure; the bytes come from the app), `listing/target-rows.ts` (`targetRows`: the marked rows, else the cursor's row, for file commands, Properties and drags); the entry `src/index.ts` re-exports one barrel per area (`<area>/index.ts`), and the `testing` entry holds in-memory fakes (`MemoryNavigationHistory`) |
| `ui-kit`                          | Presentational components, props in and events out: `FileList` (virtualised listbox with `aria-activedescendant`; reports mouse and pen buttons with the row under the pointer, `ListPointerEvent`), `TabStrip` with `StripTab` (browser tabs with a mouse, pills with a finger; press, right-click menu at the pointer, middle-click close, a close button, element refs for drop targets), `Splitter` (the panels' separator), `Menu` (a popup at the pointer or its anchor on fine input, a sheet on coarse unless `popupOnTouch` asks for the popup at its anchor (the drop menu); shortcut hints, separators, a `preferred` item drawn in the accent colour that takes focus; an item with `children` opens a submenu, a flyout on fine input and a drill-down with a back row in the sheet; an item's `action` is a trailing icon button on its row, a menu item of its own reported to `onAction(actionId, itemId)`), `PathBar` (with an `end` slot for what modules put there), `FunctionKeyBar` (each key with the command's icon and title), `LeadingIcon` (a command's decorative icon before a text label, also in the desktop header), `Glyph` (every command icon: a name, or a plugin's SVG as a CSS mask, with the plugin badge for a plugin's command; ADR-0026), `ActionBar` (measures how many `--fd-hit-area` slots fit and reports them), `SortableList` (dnd-kit: a list put in order by the handle before each row, dragged with mouse, pen or finger or moved with the keyboard, announced to screen readers; rows named after their items; an optional marker line; the bookmarks and the action bar settings use it), `edgeScrollStep` (`edge-scroll.ts`, the phone drag's edge scrolling), `AddList` (items to add to a list, an Add button each), `Banner`, `StatusMessage`, `StatusLine` and `StatusBand` (a note's optional `action`: a button after its text), `JobsDrawer`, `JobsIndicator`, `ProgressRing`, `ProgressBar`, `ProgressStrip`, `JobCards`, `CornerPanel` (a non-modal popover rising from a control in the bottom-right corner, at most `min(60dvh, the space above)` high and up to `--fd-panel-width` (40rem) wide (a phone's full width less the collision padding), pinnable, optionally closed by Back with `closeOnBack`; it does not scroll, its content does); `FileList` has a compact variant (two-line rows) and reports the pointer type of clicks; component tests with Testing Library by role                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `core-api`                        | The transport-neutral core API (OQ-3 A): `core/create-core.ts` (`createCore`, builds the `JobCoordinator`, `Maintenance`, plugin coordination and the use cases from ports), `dispatch/` (`createCoreApi`: `handle(routeName, request, meta)` for every JSON route, `prepare` and `streams` for the stream routes, `identify`, `errorBody`; request validation against the contracts in a fixed order, identity through `IdentityProvider`, idempotency keys, response validation, `ApiErrors` with OS path redaction), `handlers/` (one handler per JSON route, keyed by name; a route without a handler does not compile), `streams/` (the core side of the byte routes: access checks and use case calls, the transport moves the bytes), `events/` (`routeEvent` and `EventSession`, the event protocol without its framing), `mapping/` (domain to DTO mapping, error bodies) and `wire/` (domain to wire codecs for paths, plans, labels, progress and errors; the only entry the Node adapters and the job runtime may import, `@fdash-app/core-api/wire`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `apps/server`                     | `core/maintenance-schedule.ts` (maintenance at startup and every 10 minutes), `transport/http`: only the Fastify glue over `@fdash-app/core-api` (`registerRoute` registers every JSON route of the contracts by name and maps an outcome to a status, an `ETag` and a body; `http-status.ts`, the one error-code-to-status table; CSRF header and Origin check; `If-Match` and `Idempotency-Key` read from headers; SPA fallback; the stream routes registered by hand: file content with `Range`, `PUT /fs/upload` and `PUT /jobs/:id/files/:index` in their own Fastify scopes, `POST /plugins`, `GET /jobs/:id/download`, plugin assets and capability content), `transport/ws` (`WS /api/v1/events`: Origin check before the upgrade, then the core API's `EventSession` over WebSocket frames, with the hello timeout, pings and the back-pressure limit), `composition/start-core.ts` (`startCore`: wires SQLite, the plan store, the forked worker pool, plugins and the per-user state files, each checked at startup; shared with the desktop core process through the `core-host` entry), `main.ts` (`startCore` plus Fastify)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `apps/worker`, `apps/plugin-host` | Process entry points                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `apps/desktop`                    | Electron app (desktop-v0.1.0, "Desktop app" below): `src/main` (window, `fdash:` scheme, core process supervision, permission policy `permission-policy.ts` granting only `clipboard-sanitized-write` to the app page, title bar colours), `src/core` (the core utility process: `startCore` from `@fdash-app/server/core-host` plus the IPC servers), `src/preload` (the window bridge), `electron-builder.config.cjs`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `apps/web`                        | React SPA: `infrastructure/` (the only place with browser I/O: `createHttpCoreClient`, its JSON route calls derived from the contracts' `routes` table by `routeCalls` (B7), with idempotency keys, `BrowserEventStream` for `WS /api/v1/events` with backoff, `browserPlatform` for downloads, file picking, theme and key events, version watcher, chunk reload, `random-uuid.ts` (`randomUuid`, the app's only source of random ids: `crypto.randomUUID` in a secure context, else `crypto.getRandomValues` with web-core `formatUuidV4`, else non-cryptographic `Math.random` bytes; `Platform.newId`, the idempotency keys and the service worker's share ids use it, and ESLint forbids `randomUUID` elsewhere), `localDeviceSettings` (the `DeviceSettingsStore` on `localStorage`, memory fallback), `localWorkspaceLayout` (the `WorkspaceLayoutStore` on `localStorage`, written 300 ms after the last change and when the page is hidden or left), `navigator.vibrate`, the clipboard API, the pointer media query and `BrowserNavigationHistory` (the History API, `location` and `popstate` as the `NavigationHistory` port) behind `Platform`), `features/` (TanStack Query hooks for panels, settings, jobs and the per-user data store, live events applied to the query cache, file actions that prepare and submit plans (the drop of a drag included), the workspace store, the keyboard hook, `clipboard/use-clipboard.ts` (`ClipboardActions` on the drafts API), `folder-picker/use-folder-picker.ts` (`pick()` resolves to the chosen folder or `null`), `layout/use-layout.ts` (measures the shell with `ResizeObserver` and applies the layout policy), `gestures/use-touch-gestures.ts` (touch events into the `web-core` gesture tracker), `gestures/use-pull-to-refresh.ts` (the spinner's state until the refreshed listing arrives), `drag/` (dnd-kit: mouse and long-press sensors start drags; `DragLayer` tracks the pointer and Shift, draws the ui-kit `DragBadge` at the pointer and follows web-core's `dropOutcome` (transfer at once, ask in the `DropMenu` at the drop point, or nothing), making no decision of its own; a finger's position comes from the long-press sensor itself (touch events stay with the pressed row even after a tab switch removed it), `use-spring-load.ts` feeds web-core's `springLoad` with `Platform.now` and a wake-up timer, `use-edge-scroll.ts` scrolls the shown list near its edges once per frame (ui-kit `edgeScrollStep`); the drop menu's question is kept by the shell (`ui/use-shell-drag.ts`), so it survives a layout change; `DropZones` holds the panels, lists and tab headers the layouts register (the single layout: the shown tab as its panel's zone and list, and the strip's tabs) and names the `DropTarget` under the pointer (rows through ui-kit `fileListRowAt`, named after the rows shown so a refresh during the hover keeps the target); the highlighted target reaches the panels through `DropStateContext`; a drop starts the copy or move job (`files/use-drop-actions.ts`; a dragged selection is cleared in its source tab by id), at once with the mouse or after the drop menu's choice, which is stored as the device setting `lastTouchDrop`; `use-file-drop.ts` turns files dragged in from the computer into uploads (`uploadDropVerdict`; `files/drop-upload.ts` turns the drop into one upload with its folder tree, empty folders included, which the server creates; `files/use-uploads.ts` and `files/upload-job.ts` create the upload job, ask about existing names before it starts, send its files in order and stop when the job is cancelled on any device, ADR-0029; `useFileActions.uploadPrepared` takes the one upload as soon as a drop is accepted, so a second drop meanwhile is refused with a notice); the browser side is the `DragEnvironment` port (`drag-environment.ts`, implemented by `infrastructure/browser-drag-environment.ts`: `elementFromPoint`, Shift and Escape, HTML drag events; `infrastructure/dropped-items-reader.ts` reads folders with `webkitGetAsEntry`, never rejects, and names what it cannot read so the upload reports it)), `shell/` (the app shell's hooks: context and command runner, notices, panel signals and handlers, dialog actions, `use-navigation.ts` (creates and runs the navigation controller, selection back entry), `use-list-mouse.ts` (runs the web-core pointer policy with the hold timers and the ring at the pointer), `use-shell-menus.ts` (the open menu and Properties; the file menu at the pointer or at the cursor row)), `jobs/use-job-corner.ts` (the jobs panel's open and pinned state, the job a chip's label shows in view, and the job cards, with `Platform.now` and the hide timer)), `ui/` (app shell (shared state, the selection point), `layouts/` (the layout compositions, see "Layouts"), clipboard drafts shown with the jobs (a chip on the jobs bar and a "Not started" row with Start (icon, `job.start`) and X at the top of the jobs list; no separate drafts bar; the corner's cards show outcomes only, web-core `jobs/job-cards.ts`), the places view, folder picker, command menus (ui-kit `Menu`: file context, tab, path, More, Sort, Selection), the Properties view (`info-sheet.tsx`, ui-kit `Modal`), the clipboard choice dialog, job questions (`job-questions.tsx`: conflict dialog and job endings) and job items (`job-items.ts`), modal dialogs (ui-kit `Dialog`) for settings (with this device's layout, input, density, mouse selection and Drop on touch), the keyboard shortcuts page (`shortcuts-dialog.tsx`, `shortcut-row.tsx`, ui-kit `Keycap` and `KeyRecorder`, state in `features/settings/use-shortcut-editor.ts`; Settings keeps its unsaved edits as a `SettingsDraft` while this page or the action bar page is open), the action bar page (`action-bar-dialog.tsx`: the two lists of `actionBar` in ui-kit `SortableList`s (owner decision 2026-12-22: reordered by handle like the bookmarks) with the marker from web-core `moreStartsAt` and this device's slots from `features/shell/use-action-bar.ts`, the plugin commands to add in an `AddList` under each), file actions, conflicts and uploads), `i18n/` (i18next, English); `features/errors/error-text.ts` translates `errorReason` through `errors.*` keys; `infrastructure/ws-event-stream.ts` `eventsUrl` builds the event socket URL from the HTTP client's base URL; dialogs abort their `CoreClient` calls through `CallOptions.signal` when closed; component tests with Testing Library and happy-dom (`src/test-support/render.tsx`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

## Request path (example: list roots; a listing goes the same way)

1. `RootsView` (React) asks `CoreClient.listRoots()` through TanStack Query.
2. The client's derived `listRoots` call (`routeCalls`, one method per JSON route of the `routes`
   table) calls `GET /api/v1/roots` and validates the body with `routes.listRoots.response`.
3. `registerRoute` (apps/server) checks CSRF and Origin for mutating routes and hands the request to
   `CoreApi.handle("listRoots", request, meta)` (packages/core-api), which validates it against the
   contract, resolves the identity (`IdentityProvider`), calls `ListRoots.execute(identity)`, maps
   domain `Root` to `RootDto` and validates the response against the same schema. The HTTP layer
   only turns the outcome into a status and a body.
4. `ListRoots` reads `RootRegistry`; `LocalRootRegistry` holds roots from configuration. OS paths
   never leave the adapter.
5. A listing (`GET /fs/list?path=<encodeQuery of the text form, /media/a/b>`) is parsed strictly
   (`decodeQuery`, canonical `VfsPath.parseText`), then `ListDirectory` asks the `AccessPolicy`,
   resolves the provider through `RootResolver` and `LocalVfsProvider` lists by real path. File
   content is the only response that is not JSON: it streams from the provider straight into the
   HTTP response, opened only when the body is read.

## Boundaries and conventions

- Workspace packages export TypeScript source under the `@fdash-app/source` condition (Vitest, Vite,
  `node --conditions=@fdash-app/source` in development) and compiled `dist` for production (ADR-0009).
- Pure packages (`domain`, `application`, `web-core`) compile with `lib: es2024` and no host types, so
  any use of a host API is a compile error.
- Errors: domain `Result` values inside the core; the core API turns them into the contracts'
  error bodies (`ApiErrors`, transport-neutral codes); one table in apps/server maps error codes to
  HTTP statuses; a test asserts the domain and contract error code lists are identical.
- Transports (OQ-3 A): everything that is not HTTP-specific lives in `@fdash-app/core-api`. A second
  transport, such as the desktop app's IPC channel (brief 14), is an adapter only: it builds
  `ApiRequest` (params, query, body, `baseRevision`, `idempotencyKey`) and `RequestMeta` (headers,
  possibly none) from its messages, calls `CoreApi.handle` for JSON routes, `prepare` and `streams`
  for byte routes (passing request bodies as `ByteSource` and moving response bytes over its own
  binary channel, never in a JSON message, ADR-0014), opens an `EventSession` per client with an
  `EventSink` for its framing, and maps error codes to whatever its framing needs. It needs no CSRF
  rule, no status table and no local port.
- Every HTTP response carries `x-fdash-api-version` and `x-fdash-build`; the client reloads on an
  incompatible API major version (ADR-0015).
- Mutating routes accept `Idempotency-Key`; the core API replays the stored outcome of a repeat
  (ADR-0017). Every use case checks `AccessPolicy` (ADR-0016); the core API's tests run every route
  under a deny-all policy (`dispatcher.test.ts`).
- Paths cross HTTP as structured DTOs in bodies and as escaped text in query strings; mapping is in
  `core-api` (`mapping/`, `wire/`).
- Mutating HTTP routes require `X-Fdash: 1` and a matching `Origin` (the full origin of
  `server.publicUrl`, or the `Host` header when unset). `/health` resolves no identity.
- Content-Security-Policies (brief 12, m6-plan item 9) live in one file,
  `apps/server/src/transport/http/security-headers.ts`, one per kind of response: `APP_CSP` for
  every file of the web app and the SPA fallback (`default-src 'self'`, scripts only from the
  app's files, no inline script or `eval`, `<style>` elements allowed for Radix's scroll lock,
  `frame-ancestors 'none'`); `FILE_CONTENT_CSP` for user file content (`sandbox`, nothing runs);
  `PLUGIN_PAGE_CSP` for plugin page files (`sandbox allow-scripts`, own files only); and
  `DEFAULT_CSP` (allows nothing) for every other answer, set by the `onSend` hook when a route set
  none. The Vite dev server has its own relaxed policy (`apps/web/vite.config.ts`, inline React
  Refresh preamble and the hot reload socket), in development only. The e2e suite runs every test
  under the production policy and fails on any reported violation (the `csp` fixture).
- Upload limits (m6-plan item 10): `uploads.maxFileMegabytes` reaches the client in `GET /me`
  (`limits.maxUploadFileBytes`, API 5.4.0), which refuses a larger file before sending. The server
  enforces it in `UploadFile`: a `Content-Length` over the limit is refused before anything is
  written; a stream that passes it is cut off and its temporary file removed (`VALIDATION_ERROR`,
  reason `tooLarge`). A file of an upload job must be exactly its announced size: a request length
  or a stream that differs is `sizeMismatch`. What is left of a refused body is read only up to
  `REFUSED_BODY_DRAIN_BYTES` (1 MiB), then the connection is closed.
- Tests write scratch files under `.test-tmp/` in the repository, not the OS temp directory (which can
  be memory-backed).

## Plugin lifecycle and restart

Installing, upgrading and removing plugins are staged by `PluginPackageManager` and applied at the
next start; enabling and disabling are immediate (ADR-0012).

- **Packages (M5 L4).** `FsPluginPackageManager` (adapters-node `plugins/package/`) takes an upload
  in two calls (OQ-4): `POST /plugins` streams the `.fdash-plugin` zip (raw body, like
  `PUT /fs/upload`) into `<config>/plugins/.staging/<token>/`, unpacks it with its own zip reader
  (`zip-extract.ts`: no links, absolute or `..` paths, encryption or Zip64, no two names equal
  when case-folded, no file that is also a folder; entry, size and CRC limits), reads it with the discovery's `readPluginPackage` and `checkManifest`, refuses built-in
  ids and the installed version, and answers the token, the plugin and its permissions.
  `POST /plugins/staged/:token/confirm` moves the package to `.pending/<id>/package/` (it expires
  unconfirmed after 30 minutes); `DELETE /plugins/:id` writes `.pending/<id>/remove.json`
  (`deleteData`), `DELETE /plugins/:id/pending` discards the change. One pending change per plugin.
- **Apply at startup.** `PluginManager.load` calls `applyPending` before discovery: removals, then
  upgrades (the old version folders move aside and come back on failure), then installs; staged
  packages never confirmed are deleted. A removal with `deleteData` also deletes
  `plugin-data/<id>/`, the plugin's `plugin_kv` rows (`PluginKvStore.deletePlugin`) and its state
  record. A failed change stays pending and is shown on its plugin as `pendingError`; the server
  starts anyway. A pending folder with neither `package/` nor `remove.json` is the rest of a change
  a crashed start applied already and is removed first (M5-14). A refused upload's body is read
  for at most 1 MiB more, then its connection is closed (M5-25).
- **Listing.** `withPendingChanges` adds each pending change to its plugin; a new plugin whose
  install is staged is listed `disabled` with `staged: true` (no contributions, cannot be enabled).
  `ListPlugins` answers `restartRequired` while any change is pending.

A restart follows the pure state model
`idle`, `scheduled` (mode `afterJobs`, holds queued jobs, cancellable), `restarting`, and ends in
`ApplicationLifecycle.restart()`: the Node adapter exits with code 75 and Docker's
`restart: unless-stopped` starts the container again. Clients compare `startId` after reconnecting.

- **`RestartCoordinator`** (application, `restart-coordinator.ts`) drives the model: `GET`,
  `POST` (mode `now` or `afterJobs`) and `DELETE /system/restart` call it through `GetRestartState`,
  `RequestRestart` and `CancelRestart` (`manage` on the system). Its view adds `pendingChanges`
  (`PluginManager.hasPendingChanges`), `runningJobs` and `startId`; every change is published as
  `system.restart`, which the WebSocket sends to every user.
- **Jobs during a restart.** The `JobCoordinator` implements `RestartJobs`: `holdQueued` keeps
  queued jobs from starting (a queued job's `job.updated` and its view then carry
  `holdReason: "restart"`), new uploads are refused with `CONFLICT`, `interruptRunning` kills the
  running workers and marks their jobs `interrupted` (they resume after the start), and
  `onRunningJobsChanged` reports the count after every step, so `afterJobs` restarts when the last
  running job ends. The restart itself runs after the request was answered.
- **Coming back.** `main.ts` wires `ProcessExitLifecycle` with the shutdown of a signal (HTTP and
  WebSocket, mounts, plugin hosts, the database). In Docker the restart policy starts the
  container again (`tooling/docker/check-image.sh` checks it); in development and e2e the
  supervisor `apps/server/src/dev/supervise.ts` starts the server again on exit code 75 (`pnpm dev`
  also restarts it on a source change, replacing `node --watch`, which would wait for a change).
- **File types page** (OQ-11, owner decision 2026-12-22). "File types…" next to "Plugins…" in
  the settings opens a read-only page (`ui/file-types-dialog.tsx`, same give-way-and-come-back
  pattern as the plugins page): every file type of the enabled plugins as a ui-kit `InfoCard`
  (icon, extensions, MIME types, plugin, viewers), sorted by title. web-core `fileTypesOverview`
  computes it with `viewersFor` per extension, so the default marked ("default", or "default for
  .log" when it opens only some of the type's extensions) is exactly what opening a file would
  choose, the user's "Always use" choices and this device's input included. Modules add sections
  through `fileTypesSection()`. Editing the choice among plugins that disagree is deferred (OQ-11).
- **In the UI** (brief 11.11). The plugins page is a page of the settings (`ui/plugins-dialog.tsx`,
  `plugin-list-item.tsx`, `plugin-change-dialogs.tsx`; data and actions in
  `features/plugins/use-plugin-admin.ts`, texts and rules in web-core `plugins/plugin-admin.ts`):
  each plugin with status, reason, permissions and pending change, enable and disable, Remove
  (keep or delete data), "Keep as it is" (cancel the change), "Install plugin…" (upload, then the
  confirmation with permissions and the trust statement), and above the list the restart notice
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

## Plugin manager and plugin hosts (M5, layer 1)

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
  **Memory recycling** (ADR-0034 follow-up d): once no call or lease of a host runs, the
  coordinator reads `PluginHostPool.memoryUsage` (the host's resident set; adapters-node
  `processResidentBytes`: `/proc/<pid>/status` on Linux, `ps` on other POSIX systems,
  `tasklist` on Windows) and releases a host above `plugins.recycleAboveMegabytes` (default 600) so the next call
  starts a fresh one, without counting a failure; 3 recycles within the crash window are logged as
  an error once per streak (`memory-recycling.ts`, `plugin-memory-recycling.process.test.ts`).
- **Handshake.** The core calls `lifecycle.hello` (host version, SDK versions, capabilities, the
  context `host` or `task`, the plugin id); the plugin process loads the server entry and answers
  the plugin's SDK version and its required and used capabilities. The coordinator refuses an
  incompatible answer before calling `lifecycle.activate`. The exchange (`exchangeHello`,
  adapters-node) and the rule (`incompatibility`, application: a missing required capability or
  another SDK line) are one implementation each, used by the host, a task's sandbox and an
  operation sandbox alike (M5-5), so a plugin its host refuses runs no task or operation either. Both sides use `RuntimePeer`
  (adapters-node) over the generated runtime interface (M5 layer 3), so every message is validated
  on both ends. A plugin process ends itself with SIGKILL (also when plugin code calls
  `process.exit`), because a normal exit can hang on the pending read of the binary pipe.
- **API.** `GET /plugins`, `POST /plugins/:id/enable` and `POST /plugins/:id/disable` (idempotent,
  access-checked by `ListPlugins`, `EnablePlugin` and `DisablePlugin`); disabling stops the
  plugin's work (`stopPluginWork`, see "Mounted roots and plugin operations").
  `plugins.changed` reaches every client over the WebSocket.

## Plugin commands and tasks (M5, layer 3)

- **Commands.** `InvokePluginCommand` (application) checks access to the plugin and read access to
  the selection, that the plugin is enabled and declares the command, and calls `commands.invoke`
  in the plugin host. The action decides the answer: a message, a started task (a `pluginTask` job
  with the plugin's version), a plan (checked like a core plan and stored as a pending plan the user
  must confirm), a folder to open, or a form (SDK 0.5, capability `forms`). The form waits in
  the application's `PendingForms` (in memory, 30 minutes, at most 20 per user) with the plugin's
  `submit-command` and `context`, which never reach the browser; `SubmitPluginForm` checks the
  answer with the domain's `checkFormValues` and runs that command where the form was opened,
  with `formValues` and `formContext`. The web app shows it in `PluginFormDialog` (ui-kit `Modal`
  and `FormFields`). Routes `POST /plugins/:id/commands/:commandId`,
  `POST`/`DELETE /plugins/:id/forms/:formId`.
- **Plugin columns.** `ComputePluginColumn` (SDK 0.5, capability `columns`) checks access, that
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
  `<config>/plugin-data/<id>/settings.json`, format 2 with a revision); the worker forwards them
  (`storeRequest`). The owner edits the settings through `GetPluginSettings` and
  `UpdatePluginSettings` (`GET`/`PATCH /plugins/:id/settings`, API 5.1.0): the manifest's form
  schema is checked by the domain (`checkFormValues`), a change is partial and based on a revision
  (ADR-0019), and `secret` fields are answered only as set or not. The web app draws the form with
  the ui-kit `FormFields` from web-core's `formFields`/`formAnswer`. Every host
  capability is in `OFFERED_CAPABILITIES`; a context that cannot serve an import answers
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
  (which has no network): `PluginTasks.prepare` passes the manifest's `permissions.network` in the
  `pluginTask` start (`network`, worker protocol 7 and later), job-runtime `serveHttpFetch` checks the URL
  (`networkAllows`: `http:` or `https:`, no credentials, a listed host on the scheme's default port
  or on its listed port, `*.domain` for subdomains) and calls the `HttpClient` port
  (`FetchHttpClient` in adapters-node, wired by `apps/worker`; no redirects followed, 30 s default
  and 120 s maximum timeout, aborted with the job). The body goes to the plugin on a binary
  stream. A request body is text only; the plugin host context answers `unsupported`.
- **Web.** The enabled plugins' commands are registered as `plugin.<command id>` (their own titles
  and icons, `fromPlugin`) and listed in the file menu and in More (`MenuState.pluginCommandIds`)
  while their `when` clause holds; `usePlugins` runs them and shows the plan preview (Run or
  Cancel) and a task's report (`job.showReport`, a `DataTable` with Copy).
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
  `adapters-node/src/plugins/svg-icon.ts`, carried by `GET /plugins`) and its plugin badge are
  drawn by ui-kit `Glyph` (a CSS mask from a `data:` URL, never inline markup).
- **Command categories** (owner decision 2026-12-21). A command may name a shared `category` and a
  plugin may declare categories (`contributes.categories`, `{ id, title, icon? }`); both optional.
  One rule resolves them, `resolveCommandCategories` in `contracts/src/plugins/command-categories.ts`
  (well-known ids `WELL_KNOWN_COMMAND_CATEGORIES` win, then the first declaration by plugin id,
  else a title made from the id): the discovery logs its warnings (clashes, undeclared ids) and
  `GET /plugins` carries `category` and `categories` (icons sanitised like command icons). The web
  side is the feature module `command-categories` ("Features are modules"): web-core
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

## Building, packaging and testing plugins (M5, layer 7)

ADR-0035. Every plugin, built-in or external, is built with Vite: a library build of
`src/server.ts` into one ES module `dist/server.js` with the SDK inlined, and an app build of
`ui/` into `dist/ui/` (relative URLs, no module preload) for pages. An external plugin is packed
into `<id>-<version>.fdash-plugin` (a zip with one folder `<id>/`: `manifest.json`, `dist/`,
`icons/`, `assets/`, `README.md`, `LICENSE`) by the template's `scripts/package-plugin.mjs` and
installed through the staging of the plugins page; built-in plugins ship as folders in the image.

- **Published packages.** `@fdash-app/plugin-sdk` and `@fdash-app/contracts` are publishable at one
  version (the SDK's, 0.5.0): `files` holds `dist` and `src` without tests, `publishConfig`
  drops the `@fdash-app/source` condition from `exports`, `prepack` runs `tsc -b`. Nothing in the
  build publishes.
- **Test harness.** `@fdash-app/plugin-sdk/testing` `createPluginHarness(plugin, options)` calls a
  plugin's guest exports as fdash does (handshake, commands, tasks, columns, settings validation,
  VFS mounts, operations) against an in-memory host: a fake file tree, kv by scope and caller,
  settings, `http` and `answer` handlers, streams in chunks, collected operation outputs. It logs
  every message both ways except `bytes.*`; given the manifest it validates it and enforces
  declared commands, `permissions.fs` and `permissions.network` (the worker's allowlist rule).
- **Template.** `templates/plugin` (Apache-2.0, a workspace project depending on the SDK with
  `workspace:^`): a command, a task returning a report, a viewer page, its contract test on the
  harness, the two Vite builds and the packaging script. `plugin-template.process.test.ts` packs
  the SDK and contracts, installs them offline into a copy of the template outside the workspace,
  type-checks, tests, builds and packs it, then stages, confirms and applies the package with
  `FsPluginPackageManager` and runs its command in a real plugin host.
- **Guide.** `docs/plugins.md` (brief 15.5); `tooling/architecture/src/plugin-guide.test.ts` keeps
  its manifest reference equal to the manifest's JSON Schema (every field, the required flag), its
  capability table equal to `PLUGIN_CAPABILITIES` and its SDK line list equal to
  `PLUGIN_SDK_VERSIONS`.

## Mounted roots and plugin operations

An archive opened as a folder is a mounted root: a path inside it carries `mount { source,
providerId }` (text `/media/a.zip//acme-zip.zip:/dir`, ADR-0004), so paths in tabs and jobs recreate
it after a restart. Enter mounts a file only when its extension matches a provider (confirmed by a
declared signature); signature-only matches are offered under "Open as" (`detectVfsProviders`).
Watching inside a mount watches the outermost source file; a change closes the mount. `RootResolver` (application) reaches configured roots through `RootRegistry` and opens
mounts through the `PluginVfsProviderFactory` port; the pure mount table keeps them open while a
client, a job or a nested mount holds them. A `pluginOperation` plan step lets plugin code write
only its declared outputs (declared `file` or `directory` in the manifest) through core streams into
partial files announced with `stepStarted` and renamed into place when complete, so a kill never
deletes a finished output (STATUS C-70; the former `partialFile` and `outputDone` worker messages
were removed, OQ-15 A, worker protocol 8). In a job, plugin code runs in a plugin
sandbox process started by the worker (ADR-0013). Plugin UI is a plain HTML page in a sandboxed
iframe that talks to fdash only through validated `postMessage` RPC (`FRAME_RPC`) and reads files
through short-lived capability URLs. Plugins and fdash negotiate capabilities in a handshake
(ADR-0020). The frame host is built in M5 layer 5 (see "Plugin pages and viewers").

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
  auto-disable after crashes and a handshake failure stop the same things.
- Jobs. `planPluginsLaunch` lists the plugins a plan job needs (providers of every mount in its
  paths, plugins of its `pluginOperation` steps); the worker (protocol v4) starts one plugin
  sandbox process per plugin (`PlanSandboxes`), opens every mount up front through its own
  `RootResolver` and `PluginMountFactory`, and runs the plan. `runPluginOperation` (job-runtime)
  confines writes to the declared outputs (a `file` output exactly, a `directory` output strictly
  below), applies the conflict policy per file, writes each file through a partial file
  announced with `stepStarted` (so the existing resume and cleanup apply) and removes folders it
  created when the step fails.

## Downloads of folders and selections (ADR-0033)

A folder or several items download as one file that a plugin's operation packs while the browser
receives it; nothing is written to disk and the core has no archive code. A manifest operation
with `output: "file"` may declare the role `download: { label, extension, mime }` (with the
capability `operation.download`); `GET /plugins` lists the enabled roles as `PluginDto.downloads`.

- `POST /jobs/download { sources, pluginId, operationId }`: `CreateDownloadJob` checks read access
  to each source, the role (an enabled plugin's operation), that the sources exist and share a
  folder, names the file (domain `downloadFileName`: the item, or the folder of several, plus the
  extension) and hands the job to the `DownloadScheduler` port. The `JobCoordinator`
  (`jobs/download-jobs.ts`) keeps it `queued` and unclaimed: no worker yet.
- `GET /jobs/:id/download` (`routes/download-job-routes.ts`): `OpenDownload` claims the job once for
  its owner, the coordinator queues it (lane and roots from its plan of one `pluginOperation`) and
  the response waits for the first bytes, then streams with the declared MIME type, an attachment
  disposition and no length. The response closing early cancels the job.
- The worker (`job-runtime/src/download-job.ts`) runs the operation in a plugin sandbox with the
  output kind `download`: one output, the file name only (`outputs.begin` once, `outputs.mkdir`
  refused). It opens a binary stream to the server, announced by the worker message
  `download { stream }` (worker protocol 5); `SupervisedWorker` hands it to the coordinator as the
  `WorkerEvent` `download`, which gives it to the waiting response. Progress counts the input bytes
  the plugin read.
- Unclaimed downloads fail after `DOWNLOAD_CLAIM_MS` (2 minutes) in the maintenance pass, and a
  restart fails active and queued ones, both with `DOWNLOAD_INTERRUPTED`; a download is never
  resumed or retried.
- The web side is the feature module `folder-download` ("Features are modules"). The core's
  Download (`entry.download`, `/fs/content`) applies to exactly one file and is listed only then
  (`LISTED_ONLY_WHEN_ENABLED`, which also takes module entries marked `onlyWhenEnabled`).

## Renditions and the content probe (ADR-0034, phase 1)

- **Hints.** `POST /fs/hints` (`FileHints`, access-checked, at most 200 items) answers per file
  the content probe (`probe`) and the rendition state (`rendition`): the core reads at most the
  first 8 KiB and evaluates the file types' declarative `content` rules (domain `probeContent`:
  priority, then the longer match); for renditions it picks the provider by role (a third-party
  plugin before a built-in one; extension or file type), the bucket from the client's `edge`
  (domain `renditionBucketFor`, 128 to 2048) and signs a token (`rendition-token.ts`, HMAC,
  version `r2`, expiry at the end of its six-hour step plus 18 hours, so 18 to 24 hours; ADR-0034
  amendment 2026-12-23). States: `ready` (cached), `available`, `failed`, `none`; `ready` and `available` carry
  what the cache knows of the file at any bucket (`cachedFacts`): a placeholder and the source
  image's pixel size (`pixelSize`, API 5.5.0), so a viewer's large bucket gets the placeholder
  the list's thumbnail brought.
- **Rendering.** `GET /fs/rendition?token=` (`ReadRendition`, identity from the token) serves the
  cached bytes or asks `RenditionRenderer`: one render at a time per plugin, duplicate requests
  joined, requests whose caller left dropped, a call timeout (`renderTimeoutMs`), and the host
  recycled after a failed call. The plugin reads the file through the host's source stream
  (`renditions.render`, capability `renditions`) and answers WebP bytes plus a placeholder
  (ThumbHash) and the source's upright pixel size (`source-size`, optional). An expired token is
  `PERMISSION_DENIED`. Headers: `Cache-Control: private, max-age=<seconds left on the token>,
  immutable`, `Access-Control-Allow-Origin: *`, CSP sandbox, `nosniff`. Clients recover from an
  expired token without an error: the list asks for hints again every step and once after a
  picture fails to load (`RowThumbnailImage.onFailed`), the image viewer once after a failed read
  (`RenditionStore.loadFresh`).
- **Cache.** `FsRenditionCache` (adapters-node, port `RenditionCache`): files under
  `<config>/cache/renditions/<xx>/<hash>.<format>`, an SQLite index (`index.db`, version 2) with
  key, size, source size, placeholder and last use, LRU eviction above `renditions.cacheMegabytes` (default 1024) and
  remembered failures (at most 100,000). The key holds the path, size, mtime, plugin id and
  version, bucket and format. Only the server writes it.
- **Worker threads for one plugin.** `ForkPluginHostPool` starts a host with `--allow-worker` and
  offers `wasm.threads` only to entries of `trustedWorkerPlugins`: the built-in `renditions` plugin
  with the SHA-256 of its package (`pluginPackageDigest`) taken from the app folder at startup and
  checked again at every activation.
- **Built-in plugin.** `plugins/renditions`: JPEG, PNG and WebP to WebP at every bucket, EXIF
  orientation and the EXIF thumbnail fast path, header checks before decoding (64 MiB, 24 MP),
  `wasm-vips` with worker threads, else the Squoosh codecs (`@jsquash/*`).
- **Web (feature module `thumbnails`, C-127).** The file lists' row decorator extension point
  (`FileListRow.leading`, the visible 50-row blocks of `useVisibleBlocks`) runs the module's
  `ThumbnailsDecorator`, which calls `useThumbnails`: with the module's device setting `shown` on,
  one hints request per block (web-core `renditionItems`: files an enabled rendition plugin may
  cover, by extension or by type, with `probe` where the extension is missing or ambiguous), cached
  per file revision for one token step, and per row a `thumbnailLeading` (rendition URL from
  `CoreClient.renditionUrl`, ThumbHash decoded to a tiny PNG by `placeholderImage`). ui-kit
  `RowThumbnail` draws the placeholder, then the picture, and falls back to the type icon; a
  picture that fails to load with a token not seen failing before renews its block's hints
  (`onFailed`, an expired token). Off, the module asks nothing.
- **Viewers** (ADR-0034 amendment "viewer use, as built"). A page whose plugin uses
  `frame.renditions` asks with the frame call `rendition.url` (`{ path, edge }`, edge in device
  pixels) and gets `{ url?, edge?, pixelSize?, placeholder? }` (contracts `FrameRenditionSchema`;
  apps/web `frameCalls.rendition` asks `POST /fs/hints` for one file, web-core `frameRendition`
  maps the hint, `CoreClient.renditionUrl` is absolute). A viewer's `FrameHost` asks for the opened
  file's rendition at the frame's fitted size (`FrameConnection.frameSize`) while the frame
  loads, like its content URL (`Prefetched`), and `init.rendition` carries it when it came by
  `ready`. The image viewer draws the placeholder at once, then the rendition, the original only
  when zoom needs more pixels (`plugins/image-viewer/src/sources.ts`), and fetches the next and
  previous images' renditions ahead into a bounded `RenditionStore`.
- **Content probe beyond the list (follow-up c).** One function decides a file's type, web-core
  `decideFileType` (a probed type first, else the name; says whether the content or the name
  decided, `pending` while a probe runs): row icons (`rowIcon`), viewers (`viewersFor`), Info and
  the thumbnails module use it. Answers are cached per file revision (path, size, mtime) and plugin
  set twice: in the core (`GetFileHints`) and in the browser (web-core `ContentTypes`, one store
  per core client, `useContentTypes`). Two looks: `list` (only rows whose extension is missing or
  claimed by several types, the types declaring the extension) and `open` (opening a file with
  Enter, a tap, F3 or "Open with…", and Info: every file; `anyType` in `POST /fs/hints`, API
  5.5.0: when no type of the extension matches, the other types' magic rules are tried, never
  the text rule, so a PNG named `.txt` is an image and an SVG stays an image). The viewer choice
  then drops extension and MIME matches that contradict the content, and a viewer declaring no
  types opens the types its extensions belong to alone. The File types page shows each type's
  content rules (priority first) and explains them.
- **Web.** `TabList` takes the visible 50-row blocks (`useVisibleBlocks`) for plugin columns, the
  content probe (`useContentProbe`: web-core `probedFiles`, rows' probed icons, the neutral icon
  until the answer) and the row decorators of feature modules.
- **List thumbnails are the feature module `thumbnails`** (follow-up a, ADR-0031): web-core
  `modules/thumbnails` (`THUMBNAILS_MODULE` declares the device setting `shown`, on by default;
  `renditionItems`, `mayHaveRendition`, `LIST_THUMBNAIL_EDGE`), apps/web `modules/thumbnails`
  (its `rowDecorator` asks one hints request per block with `rendition` while the setting is on,
  cached per file revision; `placeholderImage` decodes the ThumbHash; its string "Thumbnails in the
  list"). It draws with the generic ui-kit row decoration `thumbnailLeading` (`RowThumbnail`: the
  placeholder, then the picture, falling back to the type icon), which knows no renditions. Switched off or removed, nothing asks for renditions and rows keep
  their icons.

## Plugin pages and viewers (M5, layer 5)

Server side (brief 8.7, 14.1 item 6):

- Page files. `GET /plugins/:id/:version/assets/*` (`ReadPluginAsset`) serves a file of an
  enabled plugin, of its current version only, and only below the folder of one of its declared
  pages or `assets/` (`PluginManager.pages`), so server code and the manifest are never served; a
  page must lie in a folder of its own (`checkManifest`) and exist (`FsPluginDiscovery`). Files go
  through the `PluginAssetReader` port (`FsPluginAssetReader`: links are followed only inside the
  plugin folder). Every answer, errors included, carries `Content-Security-Policy: sandbox
  allow-scripts; default-src 'none'; script-src 'self'; ... frame-ancestors 'self'` (no inline
  scripts; a page opened directly in a tab still has an opaque origin), `nosniff`,
  `Access-Control-Allow-Origin: *` and `Cross-Origin-Resource-Policy: cross-origin` (the page's
  requests come from an opaque origin) and `Cache-Control: public, max-age=31536000, immutable`
  (the version is in the URL). Clients never build this URL: `CoreClient.pluginAssetUrl`.
- Capability URLs (C-33). `GET /plugins/:id/file-url?path=` (`CreateFileUrl`) answers a token for
  one file the caller may read, only for an enabled plugin whose manifest grants
  `permissions.fs: "read"`. The token is `<payload>.<HMAC-SHA256>` in base64url (`UrlSigner`
  port, `RotatingUrlSigner`: HMAC-SHA256 with a random in-memory key per day, the previous day's
  key still verifying): it names the path, the user, the
  plugin and the expiry (3600 s), so nothing is stored. `GET /fs/cap?token=`
  (`ReadContentByCapability`, no identity, cookies ignored) checks the signature, the expiry and
  that the plugin is still enabled and may read files, then reads as the token's user (access
  checked again). Answers support `Range` (shared with `GET /fs/content` in
  `content-response.ts`), carry the file content CSP, `nosniff`, `Access-Control-Allow-Origin: *`,
  exposed range headers and `Cross-Origin-Resource-Policy: cross-origin`; `OPTIONS` answers a
  preflight for `Range`. A restart ends every token. The token is in the query because it carries
  the path and may be longer than a path parameter.
- `GET /plugins` lists each plugin's `viewers` and `fileTypes` (icons sanitised by the discovery
  with the command icon sanitiser, ADR-0026). The host offers capabilities `frame.v2` and
  `frame.viewer.showing` (SDK 0.4, OQ-12); `frame.v1` (frame protocol 1) is withdrawn (M5-7).

Web side:

- Which viewers open a file is pure web-core (`plugins/viewers.ts`, `viewersFor`): the user's
  choice per extension (settings `defaultViewers`), else extension, MIME type (guessed from the
  extension, `file-match.ts`) and file type, a third-party plugin before a built-in one on a tie
  (decisions-log). File types resolve the same way (`resolveFileType`).
- Commands `entry.view` (F3), `entry.openWith`, `viewer.switch` and `viewer.close` reach the app
  through `ViewerControls` in the command context (`useViewers` in `features/viewers`); they act on
  exactly one file. The file menu lists View and Open with; the phone has them in More.
- Opening a file (`entry.open`: Enter, a double-click, a tap; owner decision 2026-12-22) is
  web-core `commands/open-file.ts`: a file a VFS provider opens on Enter is mounted
  (`BrowseContext.mountFile`), any other opens in its default viewer, and a file no viewer opens
  gets "Open with…", which always offers Download after the viewers. Tap or Enter never downloads.
  `GET /plugins` lists each plugin's VFS providers with their extensions (API 5.3.0), and the
  app's `mountFile` asks `GET /mounts/providers` only for a name one of an enabled plugin's
  providers matches (web-core `mayOpenAsFolder`, from the plugin list the query cache keeps and
  `plugins.changed` refreshes); every other file opens without that request (m6-plan item 17).
- A viewer is the ui-kit `ViewerFrame`: a full-window dialog with the page in
  `<iframe sandbox="allow-scripts">`, its URL from `CoreClient.pluginAssetUrl` plus the theme in
  the fragment (contracts `frameThemeFragment`, the `FRAME_THEME_TOKENS` read on the UI root
  through `Platform.themeTokens` when the viewer opens; the URL stays the same afterwards). The
  SDK's head script (`@fdash-app/plugin-sdk/page/fdash-theme.js`, a classic script the page
  references first in its head and ships among its own files, so the page CSP allows it) applies
  them to the page's root before its first paint; the page is shown at once (m6-plan item 17, no
  hiding until `init`). The fragment carries only the theme, never the channel's token. The page talks to
  fdash only through `postMessage`: `Platform.connectFrame` (browser: `infrastructure/frame-channel.ts`)
  delivers only messages whose `event.source` is that frame's window, and web-core `FrameHost`
  validates each message (`FrameToHostSchema`), the params and results of each call (`FRAME_RPC`),
  allows file calls only to plugins with `permissions.fs: "read"` and `invokeCommand` (fire and
  forget, `null`, no arguments: M5-8) only for the page's own plugin. A frame's window object
  survives a navigation, so the channel serves only the first document: `FrameHost` takes nothing
  before `ready` and closes on a second `ready`, and `connectFrame` closes on the frame's second
  `load` (M5-7). A navigated document can post before that `load`, so frame protocol 2 binds the
  channel to the first page with a token: `connectFrame` draws 128 random bits per connection
  (`frame-token.ts`, Web Crypto only), `init` carries it, the SDK sends it with every later
  message (`rpc.call`, `key`, `focus.leave`), and `FrameHost` closes on a frame message without
  it. Posts go to target `"*"` (the frame's origin is opaque), so the answer to a call the first
  page made just before navigating can still reach the next document until the second `load`.
  The SDK validates a call's params before posting it (M5-26). `init` carries the theme
  (`FRAME_THEME_TOKENS`), the locale, the file and the keys the app keeps (Escape and F3 close a
  viewer); file content comes from `file.url`
  (`CoreClient.pluginFileUrl`, an absolute capability URL). A viewer's `FrameHost` asks for the
  opened file's URL when it is made, while the frame loads: `init.fileUrl` carries it when it came
  by `ready`, else it answers the page's first `file.url` for that file; either way it is used
  once and later calls reach the core (m6-plan item 17).
- A viewer never waits forever (m6-plan item 16): `useFrameHost` reports a page that has not said
  `ready` within 15 s (`PAGE_START_LIMIT_MS`: its files did not load) and `ViewerFrame` shows a
  banner with Retry, which loads the page again in a new frame element; the SDK fails a frame
  call fdash has not answered within 20 s (`FRAME_CALL_TIMEOUT_MS`, `IO_ERROR`); and the built-in
  viewers show a failed content read with Retry (a new URL, the read again).
- `@fdash-app/plugin-sdk/web` `connect(window)` is the page's side: it says `ready`, accepts messages
  from the parent window only, keeps the token of the first `init`, validates them, applies the
  theme to the root element, forwards the announced keys and offers `call`, `fileUrl` (its first
  call for the opened file answers with `init.fileUrl` without a message), `onFile`, `onFocus`,
  `giveBackFocus`, `showing`, `rendition` (capability `frame.renditions`; its first call for
  the opened file answers with `init.rendition` by `preloadedRenditionFits`) and `settings`
  (capability `frame.settings`, frame call `settings.get`: the plugin's settings without secrets,
  read by the host while the page loads).
- The page shell is the SDK's (m6 item 18, A1): every page links `page/fdash-page.css` after the
  theme script and builds with `pageViteConfig` (`@fdash-app/plugin-sdk/vite`); the viewers use
  `viewerChrome` (status, note, Retry), `openViewer` (connect, locale, the reading region's name
  and focus) and `fileAccess`, the one rule for content URLs: kept until 30 s before they end, a
  new one asked once on 403 or 410 or a network error past the end, forgotten on any other network
  error, and for elements (`<img>`) asked again once on any failure. The PDF viewer reads through
  it with a pdf.js range transport (`pdf-input.ts`), so an expired URL is renewed mid-document
  and a failed range is asked again on Retry. `tooling/architecture/src/plugin-pages.test.ts`
  checks the pages, their builds and that a plugin's version is in its manifest only.
- The rendition a viewer asks (ADR-0034 amendment 2026-12-23): contracts `rendition-fit.ts`
  (`fittedEdge`, `defaultFittedEdge`, `preloadedRenditionFits`), shared by `FrameHost` (its first
  ask, from `FrameConnection.frameSize()`, with the hints item's `facts` so the core makes the
  smallest rendition when no placeholder is cached, whether or not the `thumbnails` module runs;
  again at the fitted size once the pixel size is known)
  and the image viewer (its settings `auto`, and the zoom steps 1024, 2048, original).
- A viewer page that steps through its folder (the image viewer's Next and Previous) reports the
  file it shows with the frame call `viewer.showing` (OQ-12): `init.capabilities` tells the page
  whether the host answers it (`FRAME_CALL_CAPABILITIES`; the SDK's `showing` resolves `false`
  without a call on an older fdash), `FrameHost` takes it only from a viewer and only for a file of
  the folder the viewer was opened in, `useViewers` renames the viewer dialog after that file while
  its page stays loaded (`OpenViewer.showing`), and web-core `followShownFile` puts the active
  tab's cursor on it when the tab lists it, so closing the viewer leaves the cursor there.
- `plugins/text-viewer` is the first built-in viewer, a page only (no server entry): see
  decisions-log for its reading and decoding rules.
- `plugins/image-viewer` is a page too: each image is a `Picture` (`src/picture.ts`) drawn in one
  layout box: the ThumbHash placeholder (`src/placeholder.ts`), a rendition sized to the stage,
  the original from a capability URL when zoom needs it or at once when it is not larger
  (`src/sources.ts`); fit and zoom (`src/zoom.ts`), pointer gestures (`src/gestures.ts`: swipe,
  drag, pinch; the picture area has `touch-action: none`), and Next and Previous among the
  folder's images, which it lists itself through `listDirectory` (`src/siblings.ts`), with their
  renditions fetched ahead (`src/rendition-store.ts`, at most three held). fdash's dialog keeps
  the opened file's title (OQ-12).
- `plugins/pdf-viewer` shows PDF documents with pdf.js (`pdfjs-dist`, bundled by Vite). The browser's
  own PDF viewer cannot run there: the page CSP has `default-src 'none'` (no `object-src` or
  `frame-src`) and the page is sandboxed. A sandboxed page cannot start a worker either (its origin
  is opaque), so pdf.js runs its worker code in the page (`globalThis.pdfjsWorker`, a chunk of its
  own), reads the document through the capability URL in ranges, and uses its JavaScript image
  decoders (`useWasm: false`: the CSP compiles no WebAssembly). Its data files (character maps,
  Foxit standard fonts, the decoders) are copied by the build to `dist/ui/pdfjs/` under the names
  pdf.js asks for (`src/pdf-data.ts`, `vite.config.ts`). Each page is a canvas drawn when it scrolls
  into view (`aria-busy` until drawn); no text layer, links or forms yet.

File types and icons (OQ-7):

- The core knows only kinds: root, folder, link, file and other items (`web-core/listing/file-type.ts`
  `entryIcon`, ui-kit `FileIconType`). Formats are file types that plugins declare in the manifest
  (extensions, MIME types, an SVG icon file); the discovery sanitises the icon and `GET /plugins`
  carries it as `iconSvg`. No plugin code runs per row.
- web-core `rowIcon(row, table)` gives a row its kind and, for a file, the type `resolveFileType`
  picks (the user's choice, then the most specific match, a third-party plugin before a built-in
  one); a disabled or failed plugin's types are not in the table, so its files fall back to the
  generic file icon. apps/web reads the table from the shared plugins query (`useFileTypes`) for
  the list and the Info sheet's type title.
- ui-kit `FileTypeIcon` draws a type's icon through `MaskIcon` (also used by `Glyph` for plugin
  command icons): a CSS mask of the SVG as a data URL in the colour of files, never inline markup.
- The built-in `plugins/file-types` is declarative only (manifest and SVG files, no code, no build):
  audio, image, video, text, document and archive, with the icons the list drew before.

## Plugin runtime interface (M5)

What plugin server code calls and implements is defined once in WIT, `packages/contracts/wit`
(package `fdash:plugin@0.5.0`, ADR-0023): shared types (`types`), host interfaces a plugin imports
(`log`, `kv`, `settings`, `source`, `files`, `outputs`, `job`, `http`, and `bytes`, which is local
to the plugin process), guest interfaces it exports (`lifecycle`, required; `events`, `commands`,
`columns`, `settings-validation`, `tasks`, `vfs`, `operations`), and the worlds `base` and
`plugin`. `tooling/wit-codegen` (Node only, a parser for the WIT subset the conventions allow)
generates and commits `packages/contracts/src/generated/` (TypeScript types and interfaces, zod
schemas of the JSON form, the JSON-RPC method tables `HOST_METHODS` and `GUEST_METHODS`) and
`packages/plugin-sdk/src/generated/`; `@fdash-app/contracts` exports them as the namespace
`pluginRuntime`. `pnpm gen:plugin-runtime` regenerates; a test in `pnpm check` fails when the
committed files are stale. On a process link the messages are JSON-RPC 2.0
(`plugins/runtime-envelope.ts`) with `$/cancel` and `$/stream`; bytes go on binary streams named by
id (ADR-0014). `plugins/runtime-paths.ts` converts between the core wire path and the flat WIT
path. JavaScript plugins implement `PluginGuestExports` and get `PluginHostImports`; a Rust plugin
builds from the same WIT (`tooling/wit-rust-guest`, local only). The SDK exposes no Node types
(`tooling/architecture/src/plugin-sdk-neutral.test.ts`).

## WebAssembly plugins (M5, layer 8)

ADR-0037. A plugin with `entry.runtime: "wasm"` names a `.wasm` component built against
`fdash:plugin@0.5.0` for `wasm32-unknown-unknown`. The core, install, `ForkPluginHostPool` and the
sandbox launchers do not distinguish it: the same `apps/plugin-host` entry runs it, and
`PluginProcess` serves it over the same handshake and method tables. Only the loading differs
(`apps/plugin-host/src/wasm/`): `main.ts` picks the loader by the entry's extension;
`bindgen.ts` runs jco's bindings generator (vendored as a component in
`@bytecodealliance/jco-transpile`, pinned, with own WASI stubs because jco's shims need worker
threads) on the component's bytes; `wasm-plugin.ts` checks the world (only `fdash:plugin` imports,
this package version, `lifecycle` exported), compiles the core modules, imports the glue as a
`data:` module and returns the same `PluginModule` a JavaScript entry exports. Host requests are
JSPI async imports, so a component calls them synchronously while the glue waits; jco runs one export
at a time. `component-values.ts` converts values with the generated tables `COMPONENT_TYPES`,
`COMPONENT_IMPORTS` and `COMPONENT_EXPORTS` (`plugin-runtime-component*.ts`, from
`tooling/wit-codegen`): `bigint` for 64-bit integers, kebab-case enum values and tags, JSON text
for `json`, `undefined` for absent options. A trap ends the plugin process like a JavaScript
plugin's uncaught error (a crash for the core). `tooling/wasm-test-plugin` (Rust, committed
`plugin.wasm` and `build.sh`) is the twin of the JavaScript test plugin; the plugin process tests
run both through the same assertions. Loading takes about 0.5 s and a Wasm plugin process keeps
about 110 MB RSS (ADR-0037); a cache of generated bindings is the planned optimisation.

## Stored state

Every stored JSON format has a `schemaVersion` and migrations (`defineVersionedFormat`, ADR-0018);
`fdash.yaml` has `version: 1`. User settings carry a revision, and a stale change fails with
`CONFLICT` (ADR-0019). Per user, they live in `/config/users/<userId>/settings.json`; an invalid
file stops startup. Features keep per-user data in the generic store (ADR-0032): each declares a key with
`defineUserData` (contracts `modules/<name>/`, one line in `USER_DATA_REGISTRY`), a `document` (one
value, one revision) or a `collection` (items by id, a revision per item from a counter of the
file, `maxItems`). `JsonUserDataStore` keeps `/config/users/<userId>/<key>.json` (envelope
`{ schemaVersion, revision, value }`, atomic writes, one operation per user and key at a time);
until v1 a file of an older `schemaVersion` is moved aside to `<key>.json.old` with a warning and the
feature starts empty, a file of an undeclared key is reported at startup and kept. Use cases
`GetUserData`, `SaveUserDocument`, `SaveUserDataItem`, `DeleteUserDataItem`; routes
`/me/data/:key[/:id]`, the transport checks values with the key's schema and size limit; event
`userData.changed`. In the browser web-core `user-data/user-data-client.ts` checks answers and
reapplies a document change after a `CONFLICT`; `ModuleHost.userData` gives a module its document or
collection (`UserDocument`, `UserCollection`, query key `["userData", key]`). Clipboard drafts are jobs with status `draft` in SQLite (at most 50,000 sources, a cut
only on writable roots) and expire after `jobs.draftExpiryHours`: `Maintenance` asks the
`JobCoordinator` (`expireDrafts`), which removes them on its chain and publishes `job.removed`;
`JobRepository.prune` removes finished jobs only. Interrupted jobs that cannot be decoded are
`notResumable`. A resumed job that waits for the startup cleanup stays `running` with
`progress.waiting` set (live only, never stored).

**Completed steps of a resumed job** (F-07): `JobRepository.completedStepRefs(jobId, { after, limit })`
returns one page of refs, ascending, by keyset (`ref > after`); SQLite reads it from the partial
index `job_steps_completed` (schema version 6), so a page costs the same however many pages came
before. `WorkerStartRequest.completedSteps` is a `CompletedStepSource`: the application hands the
pool `storedCompletedSteps(jobs, id)` (`NO_COMPLETED_STEPS` for a first run), and
`SupervisedWorker`'s `CompletedStepPager` reads a page only when it sends it, the first with
`start`, the others when the worker asks (`nextCompletedSteps`). A page that cannot be read fails
the job (`result` with the error, then the worker is killed). `RetryJob` walks the refs page by page
(`forEachCompletedStepRef`). The server therefore never holds all refs of a job at once; the
worker keeps them as a set while it runs.

**Names a target root cannot store** (G45): `RootCapabilities.nameRules` (domain `NameRules`:
`charset` `posix` or `windows`, `requiresUtf8`, `maxLength`; API 5.6 `RootDto`, worker protocol 9)
says which names a root takes. `LocalRootRegistry` starts from the platform (`defaultNameRules`:
Linux POSIX without a UTF-8 requirement, macOS POSIX with it, Windows rules on win32), probes
writable roots in their probe folder (`probeNameRules`: a name with `<` and `?`, one that is not
UTF-8), and a root configured with `windowsNames: true` gets the Windows character rules whatever
the probe found (a read-only root, a share that maps characters; in `FDASH_ROOTS` the suffix
`:rw:windows`), its UTF-8 requirement and length staying as the platform and probe say.
Mounts have no rules. In the worker,
`TargetNames` (job-runtime) checks every name a copy or move would write during the scan phase,
before any byte is written: a refused name becomes the question `invalidName` (source, target,
`problem`, `suggestedName` from domain `safeName`; contracts `InvalidNameQuestionSchema`, API 5.5,
`job.updated` v7), answered like a conflict with `skip` or `rename` and optionally for all; the user
cancels the job to stop it. A skipped folder is not scanned further. The execution asks the same
`TargetNames` again and gets the recorded answers, so it never asks twice; names are never changed
without an answer and never normalised. Names a plan gives itself (`mkdir`, `rename`, `writeFile`,
a plugin operation's declared outputs and folders it creates) fail the job with `INVALID_NAME`
(details `problem`, `suggestedName`) in the scan or before the folder is made; a file a plugin
operation writes (unpacking) is asked about before its bytes come. Answers are not stored: a resumed
job asks again for the names it has not written yet. An upload (ADR-0029, no waiting jobs) is
refused by `CreateUploadJob` with `INVALID_NAME` before anything is created, a single file sent
with `PUT /fs/upload` by `UploadFile` likewise (M6-24). The Windows device names (`CON`, `PRN`,
`AUX`, `NUL`, `COM0` to `COM9`, `LPT0` to `LPT9` and the superscript digits, with any extension)
are one domain rule, `isWindowsDeviceName`, used by `NameRules` and by the adapter's
`platformNameProblem` alike. The web shows the question in
`InvalidNameDialog` (Skip, Use suggested name, Cancel job, apply to all).

**Retry of a failed job** (owner decision 2026-12-21): `failed` stays terminal. `RetryJob`
(`POST /jobs/:id/retry`, API 1.1) builds a new plan job from the failed job's plan (domain
`job-retry.ts`: `buildRetryPlan` under a new id, without the move, rename and delete operations
that recorded a finished step and whose sources are gone; `retryConflictPolicy` turns `ask` and
`rename` into `skip`, so items the failed run finished are not asked about or copied twice;
`overwrite`, `overwriteIfNewer` and `skip` stay), checks it like a submitted plan (a plugin plan
whose plugin or inputs are gone fails with the reason) and hands both to `JobScheduler.retry`,
which marks the failed job `retriedAs` (column `retried_as`, SQLite schema version 4) and queues
the new one on its chain. A retried job answers its retry again (idempotent per job). Only plan
jobs are retried; a failed plugin task is removed and started again from its command. The web
app's Retry is the feature module `retry` ("Features are modules"); the route stays a core API. The failed
job stays in the history ("Failed: ...; retried"); the jobs bar shows only the retry.

**Job labels** (owner decision 2026-12-21): the core never sends a finished sentence for a job.
`Job.label` is a domain `JobLabel` (`job-label.ts`): `copy` or `move` (items, `target?`, absent while
a clipboard draft waits; a cut draft is a `move`), `delete`, `rename` (`newName`), `newFolder`
(`target`), `plugin` (`pluginId`, `commandId?`, `title`: the plugin's own wording, else its
command's manifest title, and `items?`: the selection when the title does not name it) and `text`
(a job stored before, with its old text). Items are the first `MAX_LABEL_NAMES` (2) entry names and
the count. `planLabel` derives it from a plan (a core plan by its operations, a plugin plan by its
title), `draftLabel` from a clipboard draft; a pasted clipboard draft is relabelled with its target, a
plan template keeps its label and a retry keeps its failed job's. On the wire it is
`JobLabelSchema` (API 2.0.0, `job.updated` payload version 3; names as path segments, the target as
a structured path); in SQLite the column `label_json` (schema version 5, format `job-label`), with
the old text column `label` kept for rows written before, which read as `text`. The web renders it
in one place, web-core `jobs/job-label.ts`: `jobLabelShort` ("Copy · a.txt", "Copy · a.txt, b.txt",
"Copy · 12 items", "Unpack backup.zip") for chips and the first line of a jobs list row, and
`jobLabelLong` (`Copy "a.txt" to /work/dst`; the short form while there is no target) for
accessible names, tooltips, the row's second line, outcome cards and status messages, with words
from `jobLabel.*` (apps/web `features/jobs/job-label-text.ts` passes i18next's `t`).

**Clear finished** (owner decision 2026-12-21): `ClearFinishedJobs` (`POST /jobs/clear-finished`,
API 1.3) removes the user's `succeeded` and `cancelled` jobs through `JobScheduler.discard`, each
with `job.removed`, after asking the `AccessPolicy` (`control`) for each; failed, interrupted,
draft and unfinished jobs stay. It answers how many it removed; a repeat removes nothing more.
The web app's button and command are the feature module `clear-finished` ("Features are
modules"); the route stays a core API.

**Jobs that wait for Start** (ADR-0027, owner decisions 2026-12-21): a job with status `draft`
holds a `JobDraft`, a union on `kind`: a clipboard draft (`transfer`: Copy or Cut, brief 11.5) or a
plugin's plan template (`planTemplate`: the plugin's operations with fixed inputs and outputs named
below the folder chosen at Start; domain `plan-template.ts`). A plugin command answers
`create-draft(plan-template)` (WIT 0.2, SDK `actions.createDraft`, capability `jobs.drafts`, which
`InvokePluginCommand` requires of the plugin); `createTemplateDraft` checks that the operations
are the plugin's own and the inputs readable and present, and stores the job as a draft (command
outcome `draft`). `StartDraft` (`POST /jobs/drafts/:id/start`, API 1.2, idempotent) starts any
waiting job into `targetDir`: a clipboard draft like a paste (`ask` unless told otherwise), a
template as its plugin's plan (`materializeTemplate`) checked like any submitted plan
(`checkedPlan`) and run at once with its own conflict policy, the draft itself becoming the job
(`JobScheduler.consumeDraft`, as for a pasted clipboard draft: every draft, copy, cut or template, is
used up by its first paste or Start and keeps its id, owner decision 2026-12-21, API 2.1.0). Templates expire, are discarded and are listed
like clipboard drafts; the stored `draft_json` (format 2) carries `kind`, and `job.updated` is
payload version 2. In the web, `jobs/waiting-jobs.ts` lists every waiting job; `job.start` (through
`/start`) and `job.discard` act on any of them, while `clipboardDrafts` and Ctrl+V see only
clipboard drafts. The zip plugin's "Unpack" is the first such command.

## PWA (M4)

- The web app manifest `/manifest.webmanifest` (linked from `index.html`) is generated when the app
  is built (OQ-9): `generateWebManifest` (`apps/web/src/infrastructure/web-manifest.ts`) merges the
  base manifest (the app's name, `display_override`, its icons in `public/icons/`: SVG plus PNG 192
  and 512, maskable and monochrome) with the members the enabled web-core modules add
  (`ENABLED_MODULES.webManifest`; the share target module's `share_target`). The
  `fdash-web-manifest` plugin in `apps/web/vite.config.ts` runs it on the sources through Vite's
  `runnerImport` (with the `@fdash-app/source` condition, so the registry is read as it is now, never
  from a stale `dist`), writes it into the build (`dist/manifest.webmanifest`, which the server and
  the Docker image serve like any built file) and serves it from the dev server.
- The service worker is `apps/web/src/infrastructure/service-worker/service-worker.ts`, built by the
  `fdash-service-worker` plugin in `apps/web/vite.config.ts` after the app as one self-contained
  classic script, `dist/sw.js`, with the list of the build's hashed files baked in (so `sw.js`
  changes with every build) and the generated manifest's share route (`shareTargetRoute`: path and
  form field of its `share_target`, or `null`, as `__FDASH_SHARE_TARGET__`). Its decisions are
  pure functions in `sw-routing.ts`.
- Strategies: page loads network first, the cached `index.html` only when the network fails;
  `/assets/*` cache first (hashed, immutable); other app files (manifest, icons) network first;
  `/api` (HTTP and WebSocket) and every non-GET request except a POST to the build's share route
  (only when it has one) are never intercepted. The shell cache is named after `VITE_FDASH_BUILD`; a new worker installs with
  `skipWaiting`, claims open pages and deletes the other builds' shell caches, so it never holds a
  new version back.
- Registration (`infrastructure/service-worker-registration.ts`) runs after `load`, only in a
  production build in a secure context; failure is ignored and the app works without the worker.
- Share target (the `share-target` module, see "Features are modules"): the worker stores the
  shared files in the `fdash-share` Cache Storage cache and redirects to `/?share=<id>`. The app
  reads them through the `SharedFilesSource` port (`web-core`, on `Platform.sharedFiles`; browser
  adapter `infrastructure/shared-files.ts`); the module asks for a folder in the folder picker
  (only writable folders can be chosen) and uploads through the normal upload path, in both
  layouts; cancelling the picker discards the share. Shares never taken are dropped after a day
  (also by a worker built without a share route, so nothing stays behind).
- The SPA fallback answers page loads (`Sec-Fetch-Mode: navigate`, else `Sec-Fetch-Dest:
document`, else `Accept: text/html`) outside `/api` and `/assets` with `index.html`; the mode
  counts because the service worker passes a page load on with the destination `empty`.
- The server sends `Cache-Control: no-cache` for the page (also the SPA fallback), `sw.js`, the
  manifest and icons, and `public, max-age=31536000, immutable` for `/assets/*`.

## Addresses and browser history (M4)

Brief 11.12. The address names the active tab's folder and the browser's Back and Forward walk the
folder changes of all tabs.

- `web-core/navigation/folder-address.ts`: `addressOf(location)` is `/?path=` plus the URL-encoded
  text form (`/`, `:` and `@` stay readable), `/` for the roots overview; `pathTextOfAddress` reads
  it back (other parameters ignored, `+` as a space); the core parses the text, as for a typed
  path. The browser adapter replaces only the `path` parameter and keeps the others (a share)
  verbatim, so no URL serialiser rewrites the folder's encoding.
- `web-core/navigation/timeline.ts`: the pure timeline. Each entry fdash writes stores
  `{ fdash: { index, navigation?, backEntry?, shown? } }` (`history-entry.ts`): its position, the
  folder change it stands for (`{ loadId, tabId, from, to }`), a back entry's id, and the folder the
  address names (so a reload needs no lookup). Transitions return effects (`push`, `replace`,
  `go`, `runBack`, `undo`, `redo`). A `popstate` reports only the entry landed on, so moves are
  resolved by index: back entries above it are used (newest first), the folder changes between are
  undone or redone. Back entries removed while still the newest are gone back over; older ones
  stay and are skipped in the direction of travel. While a move the app started is under way,
  changes wait in a queue.
- `web-core/navigation/replay.ts`: `folderChanges` (a tab present before and after with another
  folder; switching, opening, closing and swapping change none) and `replayActions` (activate the
  tab, then its own `back`/`forward` when that holds the folder, else `navigate`; a closed tab or
  an earlier load's change replays in the active tab; a locked tab opens a new tab).
- `web-core/navigation/navigation-controller.ts`: `NavigationController` connects the timeline to
  the `NavigationHistory` port and the workspace store: records folder changes (not its own
  replays), keeps the address on the active folder (`replace`), opens the loaded address's folder
  in the active panel once (nothing when the active tab shows it already), and is the only source
  of back entries (`pushBackEntry`).
- Restoring the workspace (`workspace-layout.ts`): `App` builds the `WorkspaceStore` from the
  device's stored workspace (`WorkspaceStore.restored`) before it creates the controller, so the
  restore is the controller's starting state and makes no history entries; the loaded address's
  folder then opens in the active tab as before (a restored tab showing it already stays as it
  is). The bare page `/` names no folder and keeps the restored workspace (a reload of the roots
  overview, the app opened from its start page); `?path=/` opens the roots overview. Tab histories are not stored, and folder changes of earlier loads replay in the active tab
  (`replayActions`), so Back after a reload walks the browser's entries as before.
  `useWorkspacePersistence` hands every change to the store.
- `apps/web`: `infrastructure/browser-navigation-history.ts` implements the port
  (`Platform.history`); `features/shell/use-navigation.ts` creates the controller (in `App`) and
  runs it from `AppShell` with the selection back entry; `App` wraps the shell in ui-kit's
  `BackEntryProvider`, so ui-kit `Dialog`, `Sheet` and the dropdown `Menu` add a back entry while
  open (`useBackEntry`) and close on Back first.

## Layouts (M4)

The shell measures its own width (`useLayout`) and `decideLayout` picks the dual or the single
layout; both render the same `WorkspaceState`, so tabs, cursor and selection survive a switch.
The single layout shows one tab strip for both panels and pages through tabs with a CSS scroll-snap
pager that renders only the shown tab and its neighbours (neighbours inert and hidden from
assistive technology). Finger gestures go through the `web-core` tracker (direction lock, edge
exclusion, long-press, pull to refresh); taps are clicks with pointer type `touch`. A finger's drag
(dnd-kit, owner decision 2026-12-21) stays in the shown list: its folder rows and the strip's tabs
are drop targets, a tab held `SPRING_LOAD_MS` opens, the list scrolls near its edges, and the drop
asks "Copy here" or "Move here" in a menu at the drop point unless the device setting "Drop on
touch" (`DeviceSettings.touchDrop`) says always; paging is off while items are dragged. The page itself never
scrolls: only lists, tab strips, dialogs and the jobs panel do (`docs/testing.md`).

**Places drawer** (owner decision 2026-12-22). On the single layout the places view ("Bookmarks":
roots, bookmarks, saved tab sets) is no page of the pager but a drawer (ui-kit `Drawer`) that
slides in from the left over everything below the header: the path row, the pages, the jobs row,
the status line and the action bar (`ShellFrame`'s `below` wraps them in `PlacesDrawer`). It is
`--fd-drawer-width` wide; the shown tab shows beside it under a scrim (`--fd-drawer-scrim`) and is
inert while it is open, so only the drawer and the header with the tabs can be reached. A swipe to
the right on the first tab pulls it in (from any tab with the `edge-swipe` module), as do
`places.show` (Alt+B) and "Manage bookmarks…"; it follows the finger and snaps open or closed with
the pager's thresholds and glide (web-core `drawer-swipe.ts`). A swipe to the left on it, a press
on the scrim or the header, Back (`useBackEntry`), Escape, choosing a root, bookmark or tab set
and tapping a tab close it; the tab under it keeps its scroll position and cursor because it never
moved. Whether it is open the shell keeps as the layout surface `places` (`useLayoutSurface`, `LayoutProps.surface`, so a command can open it); the
finger's moves go through a small store (`drawer-finger.ts`) only the drawer subscribes to, so the
pages are not drawn again on every move. The drawer is a non-modal Radix dialog named "Bookmarks"
that takes focus and gives it back; what it covers is `inert` instead of the whole page being
modal, because the header stays usable.

**One selection point.** `AppShell` draws what every layout shares (wired by `useShell` in
`features/shell/use-shell.ts`: workspace store, core data, command registry and runner, dialogs,
menus, the drag layer, job questions; the command context is `useShellContext`, with its job part
in `job-context.ts`, the views it opens as one `ShellViews` group and the core's commands in
`core-commands.ts`) and is the only component that knows which layout is shown: it renders the composition `LAYOUTS`
(`apps/web/src/ui/layouts/layouts.ts`) maps the layout to. Each composition is a complete screen
with its own header, file panels and bottom bar, built from ui-kit primitives:

```
apps/web/src/ui/
  app-shell.tsx              draws useShell's state; LAYOUTS[layout] is the only layout branch
  layouts/
    layouts.ts               the selection point: layout id -> composition
    layout-props.ts          LayoutProps: header, workspace, bar, status and jobs models, the
                             frame's slots, the generic `surface` (a layout's own drawers)
    shell-frame.tsx          ShellFrame: the drag layer around header, panels and bar; `below`
                             wraps what lies under the header (the phone's places drawer)
    app-icon.ts              the app icon the headers show (the generated favicon)
    jobs-bar-slot.tsx        JobsBarSlot: the jobs row (ui-kit JobsBar) while jobs are pending
    jobs-list-panel.tsx      JobsListPanel: the jobs CornerPanel with JobsDrawer and "Clear
                             finished", rising from the anchor each layout passes
    status-line-slot.tsx     PanelStatusLine (ui-kit StatusLine with a panel's count),
                             statusLineMessages, JobsLineButton (ui-kit JobsButton)
    dual/                    DualLayout = DesktopHeader (the app menu and both PanelTabs in the
                             panels' columns, split-columns.ts) + two Panels (path bar and list)
                             with a Splitter (use-split.ts: the ratio per device) + JobsCorner (the jobs row across both panels
                             over the two status lines, the JobsListPanel rising from their
                             top with the pin, JobCards) + FunctionKeys; the status lines sit in
                             STATUS_COLUMNS (split-columns.ts: All jobs in a fourth column, the
                             message band an absolute child over columns one to three)
    single/                  SingleLayout = PhoneHeader (the app menu and PhoneTabs, one row) +
                             SingleWorkspace (path bar, Pager with single-pages.tsx) + JobsPanel
                             (the jobs row and the status line with the Jobs button, the
                             JobsListPanel rising from their top, Back closes it) + PhoneActionBar,
                             all below the header inside PlacesDrawer (places-drawer.tsx, the
                             finger's store in drawer-finger.ts)
                             (action-bar-buttons.ts: actionBarItems with icons)
```

What a bar or menu offers is data from web-core (`functionKeyItems`, `actionBarItems`,
`menuEntries`), and clicks run commands by id. The header holds no commands of its own (owner
decision 2026-12-21): its logo opens the app menu, the web-core command menu `app`
(`APP_MENU_COMMAND_IDS`: Upload, Settings, About), so a new app-wide action is one entry there. A new layout is a new folder under `layouts/` and one
entry in `LAYOUTS`. Layout-dependent behaviour (tab walking, transfer targets, back ending
selection) is decided in web-core from the layout in the command context, not in components.
Input type is decided once (web-core `decideInput`, typed `InputMode`; `DEFAULT_INPUT` where a
context names none) and changes styles through `fine:`/`coarse:` tokens; where it changes the
element (`Modal`, `Menu`) or a number (the virtualised list's row height) the choice sits in one
ui-kit primitive, where it changes behaviour in one web-core function (`renameUi`,
`needsTouchLayout`). apps/web shows every modal view as `Modal` (a sheet on coarse input, a dialog on
fine), never `Dialog` or `Sheet` directly (owner decision 2026-12-23).
Menus are popups at the pointer or their anchor on fine input (never centred dialogs) and sheets
on coarse input; their items are web-core data (`menuEntries`, ESLint bans literal `Menu` items in
apps/web, `menu-items.test.ts`). An anchored popup stays sideways inside the region its anchor
belongs to when it fits (owner decision 2026-12-22): the dual layout's panels and their header
columns carry ui-kit `MENU_BOUNDARY_MARK`, and `Menu` (`menu-boundary.tsx`) gives Radix a collision
boundary as wide as the marked region around its anchor (an element, or the element under a point)
and as tall as the window, so a menu in the left panel shifts left instead of reaching over the
right one, and leaves its panel only when it is wider than the panel.

**Header and native title bar** (owner decisions 2026-12-21, ADR-0028): the header
is one row. On a desktop it uses the panels' columns (`split-columns.ts`, the same grid as the
panels and the status lines): the app menu (ui-kit `AppMenuButton`: logo, "fdash", chevron) and
the left panel's tabs above the left panel, and the right panel's tabs above the right one after
an empty space as wide as the menu, so both start `--fd-tabs-offset` from their panel's edge. On a
phone it holds the app menu (logo and chevron) and the one tab strip. The header is ui-kit
`TitleBar`, which is the window's title bar when the installed PWA runs with the Window Controls
Overlay (`display_override` in the manifest; Electron later with `titleBarStyle: "hidden"` and
`titleBarOverlay`): its height and insets come from `--fd-header-height` and
`--fd-titlebar-start|end|top` in `theme.css` (`env(titlebar-area-*)`, zero without the overlay),
it is a drag region and every ui-kit control in it is not (`window-region.ts`). The OS window
buttons are never drawn in HTML. The header sits inside the drag layer, so its tabs are drop
targets.

**Tabs** (owner decisions 2026-12-21): ui-kit `TabStrip` draws each tab as `StripTab`. With a
mouse they are browser tabs: rounded top corners, the active tab of each panel in its path row's
colour (`--fd-tab-active-bg`) with a border without a bottom edge, joining the path row below
across the header's bottom line (an inset shadow, `--fd-header-line`, which the tab covers); in the
active panel (`panelActive`) it is accent-tinted (`--fd-tab-current-bg`) with an accent line on top
(`--fd-tab-accent-line`, an inset shadow). Inactive tabs are muted, with thin separators between
inactive neighbours; tabs are `--fd-tab-min-width` to `--fd-tab-max-width` wide. With a finger
they look the same (owner decision 2026-12-22, the pills are gone) in a finger-high strip. No folder icon: the roots tab shows its
drive, a locked tab a lock after its name. A close button named "Close <title>" runs `tab.close`
on its tab: at the active tab's end and, with a mouse, on a hovered tab; none where web-core
`canCloseTab` says no (locked, a panel's last tab). The close button is an `EmbeddedButton` after
the tab in the tab's frame (the element drawing the browser tab, the button's host); every closable tab keeps its
footprint, and every tab keeps room for its bold name, so switching tabs moves nothing. What a tab shows comes from web-core
`tabTitles` (`navigation/tab-titles.ts`, over `crumbsOf`): the folder's name, or for tabs of the
same name in one strip the path's start and end with the folders between left out
(`/media/…/audio`, more folders before the name until they differ), named by the whole path;
`apps/web/src/ui/strip-tabs.ts` turns a strip's tabs into `TabStripTab`s for both layouts. The tab list is the strip's scroll area itself, holding the tabs and the New tab button, so it never reaches past the window. The
strip elides the middle part first (cut at its start), never the start or the name.

**A tab's width** (owner decision 2026-12-22): the tab's frame is a grid as wide as an invisible
bold copy of its text (`TabSizer`, within `--fd-tab-min-width` and `--fd-tab-max-width`); the tab
itself adds no width (`contain: inline-size`) and the close button, in the grid's second column,
takes its room from the label. So a lone tab keeps its width when a second tab opens and its X
appears, and showing the X on hover moves nothing. With a finger (`coarse:`) the copy also keeps
the button's footprint on every tab that may get one: only the shown tab has it there, and its
finger-sized target would otherwise reach over the middle of a short name.

**Moving tabs** (owner decision 2026-12-22): a tab is reordered or moved to the other panel by
dragging it, by keys (Move tab left Alt+Shift+Comma, right Alt+Shift+Period, to the other panel
Alt+Shift+M) and from the tab menu. One web-core function decides and announces every way:
`placeTab` (`commands/tab-place.ts`) asks `tabDropOutcome` what placing a tab at a `TabSlot` does
(move, copy, nothing, or refused for a full panel), dispatches the reducer's `moveTab` or `copyTab`
(`workspace/tab-move.ts`; the whole `TabState` moves, so any later kind of tab moves the same way)
and posts where it went through the context's `noteTabMove` (the status line, a live region). The
commands (`commands/tab-move-commands.ts`) walk the active panel's tabs, or the single layout's one
strip across its separator. A drag: `useTabStripDrag` (`features/tab-drag/`) registers each strip
and turns a mouse press moved 6 px on a tab, or a finger's long-press then move, into a tab drag;
`TabDragLayer` (inside the drag layer) finds the strip whose drop region holds the pointer (by the
registered strips' boxes; ui-kit `stripDropBox`: the nearest element marked `STRIP_DROP_REGION_MARK`,
which is the desktop header's column above each panel, app menu and empty space included, and the
phone header's area after the app menu), reads its tabs' centres (ui-kit `stripGeometry`) and asks
web-core `tabSlotAt` for the slot: past the last tab is the end, before the first the start (across
the phone strip's separator its centre decides the panel). So a tab reaches the other panel anywhere
in that panel's header column, never over a file list. The strips draw `insertionMarker` as the
ui-kit `TabInsertionMarker` (`--fd-tab-insert`, `--fd-tab-insert-width`) and fade the dragged tab.
Ctrl copies (read on every pointer move and on Ctrl's own key events, so it switches live), Escape
cancels. A mouse drag of a tab or of files shows its cursor on the whole app through ui-kit
`useDragCursor`: `UiRoot` holds `data-drag-cursor` (`grabbing`, or `copy` while a drop would copy)
and its Tailwind utilities give every element under it that cursor until the drag ends. A tab drag
starts only on a tab and a file drag only on a list row, so dropping files on a tab works as before.

**A panel's last tab** (owner decision 2026-12-22) closes and moves out like any other: the panel
gets a new tab at once, on the home folder (`homeFolder` setting) or the roots overview while none
is set. The reducer's `closeTab` and `moveTab` take it as `replacement` (refusing a last tab
without one); web-core `lastTabReplacement` (`commands/tab-place.ts`) builds it for both the close
command and `placeTab`, so `canCloseTab` only refuses locked tabs. A locked last tab cannot be
closed but may be moved out, with the same replacement.

**More tabs than fit** (owner decision 2026-12-22): ui-kit `TabStrip` (`tab-strip-scroll.ts`)
scrolls the active tab into view, clear of the fades, whenever it or the tabs change; fades an end
that hides tabs (`--fd-tab-fade-width`); turns a vertical wheel into sideways scrolling; shows
"All tabs" (`AllTabsButton`, a ui-kit `Menu` of web-core `allTabsEntries`) after the strip only
while it overflows; and while a tab or files are dragged scrolls near its ends with
`edgeScrollStep`, so a drop place off screen can be reached.

**Path row end and jobs bar** (owner decisions 2026-12-20, 2026-12-21 and 2026-12-22, brief 11.6, 11.7 item 13): every
path row (`TabPathBar` from `panel-parts.tsx`, so both layouts get it) ends with the core's Go
home button (`ui/go-home-button.tsx` `pathRowEndWithHome`, composed once in `AppShell`: it runs
`navigate.home` in its panel, Alt+G in the active one, and opens the roots overview while no home folder is set),
then what modules put there (`pathRowEnd`; the bookmarks module's button and hotlist, see "Features
are modules"). The jobs are
`LayoutProps.jobs` (`JobsModel`: open, pinned, the job shown in view, the jobs row, the jobs
button, the list sections, the cards), built by `jobsModel` from `useJobCorner`, and
`headingEnd`, what the feature modules put on the list's heading row (`Modules.jobsHeading`).
Every job is a tile (web-core `jobs/job-tiles.ts`: its kind, progress and the command ids of its
glyphs), the same for its chip and its row in the list. The jobs bar is web-core data
(`jobs/jobs-bar.ts`: `jobsBarItems`, a chip per job not finished, newest first, plus the jobs
that ended well a moment ago, which `jobs/job-linger.ts` keeps for `JOB_CHIP_LINGER_MS`;
`jobsBarAllItem`, the jobs button's counts); the list is `jobs/jobs-panel-list.ts`
(pending, then finished, each newest first). How each job command is drawn (its name, a lead
glyph's icon and tone, a text button's text) is one model, `JobActionContribution`: the core's in
web-core `jobs/job-actions.ts` (`CORE_JOB_ACTIONS`), a module's in its `jobActions`, looked up by
`jobAction`, `jobActionLook` and `jobActionTextKey`, which throw on a command without one (a test
covers every command a tile, a row or a card can show; never a raw id on screen). Both are
translated by `ui/jobs-bar-model.ts` (`jobTileItem`) and `ui/job-items.ts` (rows with a second detail line: the state, then what the
feature modules add, `Modules.jobDetails`: the `job-times` module's when the job ran, written short
by web-core `createDateFormat`, `listing/date-format.ts`, which the file list's dates use too: the
time alone today, else the day with it, owner decision 2026-12-21) and drawn by ui-kit
`JobTile`: `JobsBar` draws as many chips as fit at `--fd-job-chip-min` (measured in the
primitive), `JobsDrawer` the rows under "Pending" and "Finished" below its heading row ("Jobs", then
`headingEnd`: the `clear-finished` module's button), which stays put while only the rows scroll. `JobsBarSlot` draws the jobs row in
both layouts above the status lines (owner decision 2026-12-21): the dual layout across both
panels, the row and the two status lines together being the anchor of the jobs `CornerPanel`
(`JobsCorner`), so the panel rises from the row's top, or the status lines' while the row is
hidden, and never covers a status line; the single layout above its status line, the row and
that line being the anchor of the same panel (`JobsPanel`, owner decision 2026-12-21, replacing
the jobs sheet), so the Jobs button stays in view and closes it again. `JobsListPanel` draws the
panel for both. Chip buttons run `job.start`, a module's job action (the `retry` module's
`job.retry`; also in the jobs list rows and cards),
`job.answer`, `job.discard`, `job.cancel`, `job.remove` and `job.showDetails` on their job
(`targetJobId`); the jobs button at the end of the status line (ui-kit `JobsButton`, "All jobs"
on a desktop, "Jobs" on a phone, always there) runs `jobs.toggle`.

**Status line and messages** (owner decision 2026-12-21, brief 11.6, 11.7 item 13): the app's
messages left the header. `useShellNotices` posts them through `useStatusMessages` (an info, or an
error where something failed); web-core `status/status-messages.ts` decides what shows
(`statusLineMessage`: the posted message while it lasts, an info `STATUS_INFO_MS`, one with an
action (`StatusMessageAction`: a button after the text that runs a command by id, such as Undo)
`STATUS_ACTION_MS`, an error until dismissed, else the first standing one from `standingMessages`: reconnecting, settings that could
not load, invalid keys) and `status/status-commands.ts` acts on it (`status.openMessage` opens
the jobs list and dismisses it, `status.dismissMessage`). An explicit reload (`view.refresh`: the
key, the action bar, a menu, pull to refresh) posts an info when the listing loaded
(`BrowseContext.reloaded`, "Reloaded /work/dst", "Roots reloaded"); automatic reloads from live
events post nothing, a failed reload shows its error in the panel. `LayoutProps.status` carries it; ui-kit
`StatusLine` draws a panel's count (`PanelCount`), the message (icon, text, ellipsis; a button
when it can be opened, an X where the layout asks for one) and the jobs button at its end. The
dual layout's status lines sit under the jobs row in a grid that follows the splitter
(`STATUS_COLUMNS`: the left line, the divider, the right line, then All jobs in ui-kit
`StatusLineEnd` as a fourth column); the messages are ui-kit `StatusBand` (owner decision
2026-12-21), the live region laid as an absolute grid child over columns one to three, so it
starts at the left panel's left edge and ends where All jobs starts without measuring anything:
while a message shows it draws the status line's surface over both counts and the divider (the
counts stay for screen readers), the text cut with an ellipsis and an error's X at its end; while
none shows it is empty, transparent and lets presses through. The phone's line carries the
messages in the count's place (the count stays for screen readers). Status line buttons use the ui-kit `Button` size
`line`: as high as the line, their press area the button itself. A job tile's (chip's or row's) Start, Retry or
Answer and its X are `EmbeddedButton`s at its ends, the tile their host: their targets lie over
the label, clipped by the tile, which draws its edge as an inner outline, so no target lies outside
the tile and none misses its edge; a row's text keeps clear of the targets (`EMBEDDED_CLEAR`). The conflict question stays in `JobQuestions`, outside
the layouts.

**Mouse** (owner decision 2026-12-20, brief 11.6): the file lists report mouse and pen buttons
(`FileList` `onListPointer`, left clicks through `onRowClick`); `useListMouse` feeds them to the
web-core pointer policy in the mode of the device setting "Mouse selection" and runs its intents:
workspace actions, the file menu at the pointer (`useShellMenus`; its `MenuScope` puts
`menuScope` into the command context, so file commands and Properties act on the cursor row alone
when the menu was opened on an unmarked row), or `entry.openInNewTab` (middle click on a folder).
Shift+F10 and the ContextMenu key run `entry.contextMenu`, which opens the menu at the cursor row.
A middle click on a tab runs `tab.close` with `targetTabId`. Lists, tab strips, the path row and
open menus keep the browser's context menu away (a right click on the path row opens the path menu
with Copy path at the pointer); text fields keep it. One place decides it: `UiRoot` installs the
ui-kit browser menu guard (`browser-menu-guard.ts`) on its document, which prevents `contextmenu`
on areas marked `NO_BROWSER_MENU`, on the page itself (`html`, `body`: where the event lands while
a modal menu holds the pointer) and on the release of a right press that began on a marked area,
because Linux and macOS send the event on the press and Windows on the release.
While the right button is held on a row, a ring beside the pointer fills over the hold
(`web-core/listing/hold-indicator.ts`: `holdIndicator(state, time)` from the pointer policy's
state, shown after `HOLD_INDICATOR_DELAY_MS`; `useListMouse` keeps it with a second timer and
drops it when `holdPending` ends; the layouts' `ShellFrame` draws the ui-kit `HoldIndicator` from
its `hold` slot, which fills by a CSS transition).

**Panel splitter** (dual layout only): the ui-kit `Splitter` reports pixels and keys,
`dual/use-split.ts` turns them into a ratio with `web-core/layout/split.ts` (minimum panel width
`PANEL_MIN_WIDTH_PX`, equal to `--fd-panel-min-width`) and saves it in `DeviceSettings.split`; the
layout passes it to its grid as `--split`.

**Inline rename** (owner decision 2026-12-22, Total Commander style). The rename command
(`entry.rename`) decides where the name is edited: `renameUi(context.input)` (web-core
`commands/inline-rename.ts`, the input as `decideInput` decided it) gives `inline` on fine input
and `dialog` on coarse; a name that is not valid UTF-8 always goes to the dialog, which explains
its `%XX` form. An inline rename puts the cursor on the edited row and requests the rename action
with `inline` (panel, tab, name, folder). `useFileActions` holds it like a dialog and runs it the
same way (same plan, core validation and conflict handling); `FileDialogs` draws no dialog for it.
`features/files/use-inline-rename.ts` keeps the edited text and its selection (web-core
`names/name-range.ts`: the first F2 selects the base name, a further F2 toggles between it and the
whole name), checks Enter (`names/inline-rename-check.ts`: unchanged closes, invalid or a name a
shown entry has keeps the editor open with the reason) and moves the cursor to the new name once
the listing shows it, if it is still on the old one. Its editor reaches every tab list through the
`ShellFrame` slot `inlineEditor` (a context `TabList` reads), and ui-kit `FileList` draws it in the
row's name cell (`editor`, the primitive `InlineNameEditor`). The editor holds the focus, so the
app keymap sees a text field (only Escape, which the editor takes first); Enter submits, Escape and
focus leaving cancel, Ctrl+A is the browser's, other function keys are swallowed, and pointer events
do not reach the list. When it ends and the focus went nowhere else, the list takes it back.
`tooling/architecture/src/layout-selection.test.ts` enforces this: no file but the allow-listed
selection point and policy files reads the layout or compares with a layout name, a layout's
folder is imported only by `layouts.ts`, the input type is read, compared with or spelt out
(`"fine" | "coarse"`) only in the listed ui-kit primitives and web-core decisions (apps/web,
ui-kit and web-core are scanned), and apps/web imports neither `Dialog` nor `Sheet` outside an
allow-list with reasons (empty).

**Phone UI** (after MiXplorer, owner decision 2026-12-20): two-line rows with a type icon chosen by
web-core `rowIcon` (the core's kind, or a plugin file type's own icon, OQ-7), the name, `date | size` and a folder's item count
(`childCount` from the core). A tap on the icon toggles the row (`tapRowIcon`), a tap elsewhere
opens it (`tapRow`), a long-press selects or extends (`longPressRow`). The action bar (`ActionBar`,
items from `web-core/commands/action-bar.ts`) is a row of icon buttons named by their commands; in
selection mode it starts with Done and the selected count over the size (`selectionSummary`),
which opens the selection menu. Its buttons are one user-ordered list per mode (user settings
`actionBar`, decoded by `web-core/commands/action-bar-order.ts`): `ActionBar` measures how many
buttons fit (a `ResizeObserver` on the bar; a slot is the More button's width and the gap, the
`--fd-hit-area` on touch) and reports it (`onSlotsChange`); the shell keeps the slots per mode
(`features/shell/use-action-bar.ts`, estimated from the width until measured) and web-core puts
the first items on the bar and the rest in More. Properties (`selection.info`) shows `selectionInfo` in a `Modal`
(a sheet on touch).
The breadcrumb row reads like the path, `/media/Deep/level 1` (the roots crumb is the leading `/`, named "Roots"; copying all crumbs gives the exact text form; in both layouts). It shows the tab's trail (`TabState.trail`, kept by `workspaceReducer` through `trail.ts` for every action that moves a tab): going up along it keeps the deeper crumbs, opening a folder off it starts a new trail, and so does a typed path or a loaded address that changes the folder (`navigate` with `freshTrail`), even to a folder on the trail; a typed path or address the core does not find is still opened (`GET /fs/parse` gives its structured form) and shows the listing's "does not exist" error; the folder shown is the `aria-current` crumb. A row too long for its space scrolls sideways (`useDragScroll`: native pan by finger, which the tab pager leaves alone, mouse drag and wheel) and a ⋮ path menu. Pull to refresh is a
spinner (`PullIndicator`), drawn by the feature module `pull-to-refresh` through `listOverlay`
from the gestures it follows (`listGesture`) and the listing query's fetching state.

## Styling (M4)

Brief stack: Tailwind CSS v4 (`@tailwindcss/vite` in `apps/web`) and Radix primitives in the
shadcn/ui style, all in `ui-kit`.

- **Styles live in the components** as Tailwind classes in JSX, composed with `cn()` (`clsx` and
  `tailwind-merge`) and `class-variance-authority` variants. There are no per-component or global
  style files.
- **One style file**, `packages/ui-kit/src/theme.css` (exported as `@fdash-app/ui-kit/theme.css`,
  imported once by `apps/web/src/main.tsx`): the Tailwind imports and `@source` paths, the
  `coarse:`/`fine:` custom variants, the `@theme inline` mapping and, in `@layer base`, the
  `--fd-*` tokens, the density and theme switches and the html/body/#root base (exactly the
  viewport, `100dvh` with a `100vh` fallback, `overflow: hidden`, `overscroll-behavior: none`).
  No class selectors.
- **Tokens** (CSS variables, the names plugins receive in M5). Colours have two tiers:
  - the **primitive palette** `--fd-palette-*` (`white`, `black`, `gray-50` to `gray-950`,
    `blue-50` to `blue-950`, `red-200` to `red-950`; the numbers are lightness steps): the only
    colour literals (hex), used by `theme.css` alone and not mapped to utilities;
  - **semantic tokens** by role, each mapped to a utility of the same name without `--fd-`
    (`--fd-header-bg` -> `bg-header-bg`): text `--fd-fg`, `--fd-muted-fg`; lines `--fd-border`;
    controls and overlays `--fd-surface`, `--fd-hover-bg`, `--fd-backdrop`; `--fd-accent`,
    `--fd-accent-fg`, `--fd-danger`, `--fd-danger-fg`; `--fd-notice-bg`,
    `--fd-folder-icon-fill`; screen areas top to bottom `--fd-header-bg`, `--fd-tabs-bg`,
    `--fd-tab-active-bg` (= `--fd-pathbar-bg`, the active tab joins its path row),
    `--fd-tab-current-bg` (= `--fd-pathbar-active-bg`), `--fd-tab-border`,
    `--fd-tab-separator`, `--fd-tab-accent`, `--fd-pathbar-bg`,
    `--fd-pathbar-active-bg` (accent tint in the active panel), `--fd-columns-bg`,
    `--fd-columns-hover-bg`, `--fd-columns-sort-fg` (the sorted column), `--fd-list-bg`,
    `--fd-statusbar-bg` (= `--fd-header-bg`, status lines and the function-key or action bar); row
    states `--fd-selected-fg`, `--fd-selected-bg`, `--fd-cursor-bg`, `--fd-cursor-outline`,
    `--fd-cursor-outline-style`, `--fd-cursor-inactive-bg`, `--fd-cursor-inactive-outline`,
    `--fd-cursor-inactive-outline-style`, `--fd-drop-outline`.
  - **Accent tints** (owner decision 2026-12-22): `--fd-accent-tint` and `--fd-accent-tint-strong`
    are `color-mix(in oklch, var(--fd-accent) N%, ...)`, towards white in the light theme (15% and
    21%) and towards black in the dark theme (40% and 47%; a mix with the dark surface's grey
    cannot keep the tints' saturation). `--fd-notice-bg`, `--fd-folder-icon-fill`,
    `--fd-pathbar-active-bg` and `--fd-cursor-bg` are the weak tint, `--fd-selected-bg`,
    `--fd-drop-bg` and `--fd-job-progress-bg` the strong one. Changing `--fd-accent` alone
    recolours every token derived from it; a theme may still set any of them itself.
    `theme-tokens.test.ts` evaluates `color-mix()` like Chromium (`colour-mix.ts`: srgb, oklab,
    oklch with powerless hues) for its contrast checks and proves each derived token follows the
    accent.

  Type `--fd-font-sans`, `--fd-font-mono`, `--fd-font-size`; spacing unit `--fd-space`; radii
  `--fd-radius-sm|md|lg`; density `--fd-control-height`, `--fd-row-height`, `--fd-row2-height`,
  `--fd-row-icon-size`, `--fd-row-icon-hit`, `--fd-name-size`, `--fd-meta-size`, `--fd-icon-size`,
  `--fd-app-icon-size`, `--fd-bar-height`, `--fd-strip-height`, `--fd-hit-area`,
  `--fd-control-gap`. Tailwind maps them to utilities (`bg-list-bg`, `text-muted-fg`,
  `border-border`, `h-control`, `h-row`, `h-bar`, `size-app-icon`, `text-name`, `rounded-md`,
  `p-2` = 2 x `--fd-space`); its default palette is removed.

- **Row states** (Total Commander style, owner 2026-12-20): a selected details row is drawn in
  `--fd-selected-fg`, never bold and with no fill; a selected two-line (phone) row gets
  `--fd-selected-bg`. The cursor (owner 2026-12-20, like Total Commander's pale blue bar): in the
  active panel a `--fd-cursor-bg` fill (a pale accent tint, deep blue in the dark theme) with a
  solid 1 px `--fd-cursor-outline` (accent) inside the row; in the other panel a dashed
  `--fd-cursor-inactive-outline` (muted) and no fill (`--fd-cursor-inactive-bg` is transparent), so
  only one panel shows a bar. Every part of both cursors (fill, outline colour, outline style) is
  a token, so a theme changes them without touching components (`theme-tokens.test.ts` expects
  them in both themes). Text and
  `--fd-selected-fg` keep AA contrast (4.5:1) on the fill (`theme-tokens.test.ts`), so a selected
  row keeps its colour under the cursor. A plain left click moves the cursor only; it follows the panel's activity, not
  the list's focus, and is drawn with a fine pointer only. Lists draw no frame: the active panel
  shows in its cursor and its accent-tinted path row. Moving the cursor never changes the
  selection; it is cleared when the tab leaves the folder.
- **Themes**: semantic colours are `light-dark()` pairs of palette entries, so `color-scheme`
  switches them. `data-theme="light"|"dark"` overrides; without it the OS preference
  (`prefers-color-scheme`) applies. Text tokens meet WCAG AA (4.5:1) on every surface they are
  drawn on and outlines 3:1 on the list, in both themes, and neighbouring areas differ;
  `tooling/architecture/src/theme-tokens.test.ts` computes this from `theme.css`.
- **Density**: `data-input="fine"` (compact desktop: 24 px controls, 28 px rows, no hit-area
  extension) or `"coarse"` (36 px controls, 44 px hit area), and on coarse input
  `data-density="compact"` (default: 36 px rows, 48 px action bar) or `"comfortable"` (44 px rows,
  52 px bar), a device setting. The hit area is an invisible centred `::after` (`HIT_AREA` in
  `ui-kit`); `--fd-control-gap` keeps it off the neighbours' visible boxes. The row sizes the
  virtualised list needs as numbers are in `ui-kit/src/density.ts`;
  `tooling/architecture/src/density-tokens.test.ts` compares them with `theme.css`.
- **Runtime values** are custom properties set inline (`style={{ "--pull": ... }}`, the list's
  `--row-top` and `--list-height`) and read by classes; inline styles set nothing else (the
  allow-list is empty).
- **Primitives** (`ui-kit`, props in, events out): `UiRoot` (sets `data-input`, `data-density`
  and `data-theme`, hosts overlay portals; `useInputDensity` and `useDensity` stay inside ui-kit), `Button` (`default`,
  `primary`, `danger`, `ghost`; sizes `md`, `sm`, `icon`, `bar`, `item`; `asChild`), `IconButton`
  (label required; tooltip on hover or a held touch), `EmbeddedButton` (an icon button inside a
  host marked `EMBEDDED_HOST`, a tab or a job tile: a fixed footprint of the icon and a small gap,
  a target `--fd-embedded-hit` tall (a finger on touch) reaching that far from the footprint's
  outer side, centred on the button and clipped by the host with `overflow: clip`, through any
  wrappers, so it never reaches past the host; the nearest clipping ancestor wins; a press never
  reaches the host; `reveal="hover"` keeps the footprint and shows it while a mouse is over the
  host; `EmbeddedMark` is a non-button icon in the same place; the only file that draws an X or
  sizes a hit area besides `hit-area.ts`, `embedded-buttons.test.ts`), `Icon` (the lucide icons
  by name),
  `AppIcon` (the app icon in the headers), `Dialog` (modal, title
  required), `Sheet` (bottom sheet), `Modal` (`Sheet` on coarse input, `Dialog` on fine); `Drawer`
  (a panel sliding in from the left over its host's content, following a finger's `drag`, the
  content inert while open; not modal to the rest of the page, owner decision 2026-12-22); all three
  draw `DialogFrame`: title on top, a scrolling body, and their `actions` prop in a bar pinned to the
  bottom (with `onSubmit` the body and the bar are one form), so no dialog can scroll its buttons
  away; Enter anywhere in them runs the bar's primary action (its submit button, else the one of
  variant `primary` or `danger`), except in a text area, on a focused button or link and with a
  modifier, and focus starts on that action when the body has no control (`dialog-primary.ts`),
  `Menu`
  (sheet on coarse, a popup at the pointer or its anchor on fine), `Splitter`, `Toolbar` with `ToolbarButton`, `ToolbarItem` and
  `ToolbarSeparator` (roving focus), form controls `Input`, `Select`, `Checkbox`, `Field`,
  `FieldGroup`, `FormError`, `ChoiceList` (choices with optional icon buttons acting on each, e.g. a bookmark's Remove from web-core's `BOOKMARK_ROW_ITEMS`; with `sort` the choices are reordered by dragging), `SortableList` (rows with a drag handle on the left, dnd-kit sortable: mouse, pen or finger on the handle only, keyboard Space or Enter, arrows, Space or Enter, Escape, with screen reader announcements; `onMove(id, toIndex)`), and `PullIndicator`. The app's components
  (`FileList` with `FileRow`, `ActionBar`, `FunctionKeyBar`, `TabStrip`, `PathBar`, ...) are built
  from them. Apps build their UI from these, so a change is made once.
- **Enforced** by `tooling/architecture/src/styling.test.ts` (one style file, no class selectors
  in it, inline styles only for custom properties, no hard-coded colours or pixel sizes in
  arbitrary values), `theme-tokens.test.ts` (no palette use outside `theme.css`, utilities named
  like their semantic token, literals only in the palette, contrast) an ESLint rule banning raw `<button>`, `<dialog>`, `input type=button`
  and `role="menu"` in apps/web, and the dependency-cruiser rule `radix-only-in-ui-kit`. `theme.css` imports Tailwind with its preflight.

## Accessibility (M6 item 11)

Target WCAG 2.2 AA (brief 11.10, `docs/progress/m6-accessibility.md`).

- **Focus indicator**: one ui-kit constant, `FOCUS_RING` (`focus-ring.ts`), with an inset form for
  controls inside a tight row and an outlined form for list rows: a ring in `--fd-focus-ring`
  (3:1 on every surface) plus a transparent outline that forced colours paint. `styling.test.ts`
  refuses `outline-none` elsewhere except in listed containers that draw their own focus.
- **File list**: the cursor row is the list's focus indicator; drawn on fine input and, on any
  input, once a key was pressed in the focused listbox (`data-keyed`, `useKeyedFocus`). A selected row shows
  a check mark in place of its icon or thumbnail. An option's description reads its metadata
  (`apps/web/src/ui/row-description.ts`). The inline rename field lies over its row in a layer
  next to the listbox (`FileRowEditor`), never inside an option.
- **Tab strip**: the scrolling strip holds the tablist and, after it, New tab. Shift+F10 or the
  ContextMenu key opens the menu of the focused tab and of the path row (`menu-key.ts`).
- **Jobs panel**: `CornerPanel` marks its panel `data-key-panel` and moves focus to its
  `[data-autofocus]` row only when opened by a key, giving focus back when it closes. The jobs
  list is a roving list (`useRovingRows`); the focused row's id flows back as `focusedJobId` into
  the command context, and the platform's focus kind `panel` lets the `jobs.` and `job.` commands
  run there while F-keys stay blocked (`key-press.ts`).
- **Keys**: Tab switches panels while `panel.focusOther` can run and otherwise keeps its browser
  meaning (`PASS_WHEN_DISABLED`).
- **Sortable lists**: a click or tap on a handle opens `SortableMoveMenu`; dragging and keys stay.
- **Viewers**: the frame host learns that focus entered the iframe (`focusEntered`), and a page's
  `giveBackFocus` moves focus to the viewer's Close button.
- **Motion and zoom**: every transition or animation has a `motion-reduce:` partner
  (`styling.test.ts`); touch areas that pan add `touch-pinch-zoom`.
- **Targets**: coarse input gives the status line's `line` buttons at least 24 × 24 px inside the
  line (`--fd-line-target`, `--fd-line-min-height`; brief 11.7 item 11).
- **Title and overlay**: `useDocumentTitle` sets "folder - fdash" through `Platform.showFolderInTitle` (the app part is the page's own title); the
  restart overlay is a modal dialog that holds the focus.

## UI tests

End-to-end specs use page objects in `e2e/pages/` only; selectors are roles, accessible names and
documented `data-testid` values (`docs/testing.md`), enforced by ESLint and a registry test.
`desktop-*` specs run on the desktop profile, `mobile-*` specs on the Android profile with real
touch input over CDP.

## Desktop app (desktop-v0.1.0, ADR-0006)

The Electron app (`apps/desktop`, Electron 46.0.0-beta.7) runs the same core as the server and
loads the same web build; only the transport and the frame around the page differ.

```
Electron main process (apps/desktop/src/main)       window, `fdash:` scheme, single instance lock
  │  utilityProcess.fork ─▶ core process (apps/desktop/src/core)    startCore() of apps/server, no Fastify
  │                           ├─ fork (Node mode, ForkProcessLauncher) ─▶ workers, plugin hosts (as in the server)
  │                           └─ createCoreApi() + createFetchHandler()
  ├─ MessagePort per window ───────────────▶ core: JSON route calls and the event protocol
  └─ protocol.handle("fdash") ─ port per request ─▶ core: stream routes and the web build
renderer (apps/web build, sandboxed, context isolation)
  preload: forwards the window's port, exposes `window.fdashDesktop` (version, window buttons)
```

- **One composition.** `apps/server/src/composition/start-core.ts` (`startCore`) holds all core
  wiring (config, SQLite, roots, plugins, worker pool, timers); `apps/server/src/main.ts` adds
  Fastify, the desktop core process (`core-main.ts`) adds the IPC servers. The desktop app imports
  only `@fdash-app/server/core-host` (dependency-cruiser `ENTRY_ONLY`); its main process, preload
  and shared code never import the core (`desktop-main-no-core`).
- **Core process.** A `utilityProcess`, never the main process: a crash or a memory blow-up of
  the core cannot close the windows. The main process restarts it after exit code 75 (plugin
  restart) or a crash (at most 3 quick crashes a minute, then an error box) and hands every window
  a new channel. Workers and plugin hosts are forked from it in Node mode exactly as in the server
  (the `RunAsNode` fuse stays on).
- **Logs.** The core's stdout and stderr are piped (a packaged app on Windows has no console)
  into `<userData>/logs/fdash.log` (`app.setAppLogsPath`), together with the main process's own
  entries and its uncaught errors, one JSON object per line in pino's shape like the server's
  (`main/logging/`: `RotatingLogFile` rotates at 5 MiB and keeps 3 older files, `DesktopLog` keeps
  the core's pino lines as they are and wraps other output). Every unexpected exit is logged with
  its exit code (NTSTATUS codes in hexadecimal) and the core's latest error lines; the failure
  dialog shows those lines and the log file's path and offers to open the log folder.
- **Window channel.** The main process creates a `MessageChannelMain` per window and gives one end
  to the core (`window` control message) and the other to the page (through the preload, as a
  window message). Messages are JSON text, never structured clones of large objects
  (`DesktopClientMessageSchema`, `DesktopCoreMessageSchema` in `contracts/src/ipc`): a `call`
  carries a route name and its request (params, query, body, revision, idempotency key) to
  `core-api`'s handler of that name and gets the outcome and the versions back; `events.*` carry the
  WebSocket protocol's text messages per connection. Stream routes are refused on the channel.
- **`fdash:` scheme.** A privileged standard, secure scheme with fetch, CORS and streaming. Each
  request gets its own port to the core; bodies move as byte frames of at most 256 KiB with a
  credit window of 4 frames in each direction (`ByteChannel`), so neither side buffers a whole
  file. The core answers with `createFetchHandler` (`apps/server/src/transport/fetch`): the stream
  routes of the HTTP API (content with `Range`, capability content, renditions, plugin assets,
  downloads, uploads, plugin installs) with the same headers as Fastify, and the web build with
  an SPA fallback; JSON routes are not served there. Mutating requests need the CSRF header and,
  when an `Origin` is sent, `fdash://app` (`checkAppRequest`, since the URL standard gives custom
  schemes the origin `"null"`). Plugin pages keep their CSP sandbox (opaque origin).
- **Web side.** `appEnvironment()` (`apps/web/src/infrastructure/app-environment.ts`) picks the
  desktop adapters when the preload's bridge is present: `createHttpCoreClient` with a
  `PortRouteTransport` (the route calls over the channel) instead of `HttpRouteTransport`, the same
  `BrowserEventStream` over a port socket, `desktopPlatform` (browser services plus
  `desktopVersion` and `followTheme`), and no service worker. URLs (`contentUrl` and friends) stay
  relative, so they resolve to `fdash://app/...`. Components do not know which one runs.
- **Window.** `titleBarStyle: "hidden"` with `titleBarOverlay` (the ADR-0028 header as in the PWA);
  `Platform.followTheme` reads the header's colours on the UI root when its theme attribute or the
  OS scheme changes and the main process applies them with `setTitleBarOverlay`. The app menu is
  removed; links to `http(s)` open in the system browser, navigation away from `fdash://app` is
  blocked.
- **Permissions.** `installPermissionPolicy` (`src/main/permissions.ts`) installs request and
  check handlers on the default session that grant only what the app uses
  (`GRANTED_PERMISSIONS` in `permission-policy.ts`: `clipboard-sanitized-write` for copying a
  path, asked by the main frame of `fdash://app/`), deny every other permission, every device
  (HID, serial, USB) and every `<webview>`. Electron would grant them by default.
- **Data.** `userData` is `<appData>/fdash` (or `--fdash-data-dir=<folder>`); the core's state
  folder is `<userData>/core` (the server's state files and SQLite, apart from Chromium's own
  folders, whose `Cache` would clash with fdash's `cache` on case-insensitive file systems). Roots
  come from `<userData>/core/fdash.yaml`, the server's configuration file: on first start the app
  writes one with the home folder as root `home`, which the user edits like the server's.
- **Packaging.** electron-builder (`apps/desktop/electron-builder.config.cjs`): app.asar holds only
  a bootstrap; the app, the core and the built-in plugins are real files in `resources/core`, the
  runtime bundles of "Build and delivery" (staged by `tooling/desktop/stage-desktop.mjs` with
  `stage-runtime.mjs --desktop`: about 300 plain files, copied the same way on every system;
  `tooling/desktop/package-desktop.mjs` runs the whole build for CI and `package:local`),
  because the permission model grants real paths. electron-builder keeps Electron's
  `LICENSE.electron.txt` and Chromium's `LICENSES.chromium.html` next to the executable
  (Contents/Resources on macOS). macOS builds are signed ad hoc (`identity: "-"`, no hardened
  runtime), so Gatekeeper offers Open instead of "damaged" (docs/releasing.md). Release flow in
  docs/releasing.md "Desktop line".
- **Tests.** Unit tests of both scheme ends and the window server over Node message ports, a
  process test of the core process under plain Node (`test-fixtures/node-core.mjs` stands in for
  Electron's `parentPort`), and an end-to-end test driving Electron (`e2e/electron`,
  `pnpm test:e2e:desktop`, docs/testing.md "Desktop app"). Measurements:
  `tooling/startup/measure-desktop.mjs`, results in docs/progress/m6-performance.md "Desktop".
- **Not yet.** Detached windows (ADR-0038), auto-update, signing with a developer identity and
  Electron fuses (M6-28).

## Build and delivery

- `pnpm check`: `tsc -b`, Biome, ESLint (type-aware rules), dependency-cruiser, Knip, Vitest
  (133 s on the shared development machine, above its 2 minute budget;
  docs/progress/m6-performance.md section 3; M5-19 is with a separate agent).
- `pnpm test:e2e`: Playwright, Chromium desktop and Pixel 7 profiles, against the server started from
  source serving the built SPA.
- `pnpm build`: `tsc -b` then Vite for the web app.
- `Dockerfile`: multi-stage on `node:26-slim` (Debian, glibc). The build stage installs everything,
  compiles the runtime apps (`tsc -b apps/server apps/worker apps/plugin-host`), builds the web
  bundle and the built-in plugins, then stages the runtime files with
  `tooling/docker/stage-runtime.mjs` ("Runtime bundles" below). The staging copies the root `LICENSE` and `THIRD-PARTY-NOTICES.md`, the web bundle's
  `THIRD-PARTY-LICENSES.md` (Vite `build.license`), every plugin page's licence file and the
  renditions plugin's `dist/licenses` (wasm-vips with LGPL-3.0 and GPL-3.0 texts,
  wasm-feature-detect, thumbhash), writes the licences of the bundled npm packages into
  `THIRD-PARTY-LICENSES.md` and ends with `node tooling/release/src/cli.ts check-stage`
  (`tooling/release/src/staged-tree.ts`, `staged-shape.ts`): it fails when the tree has 500 files
  or more, is over its size budget, holds a link or a `node_modules` folder, lacks the worker or
  plugin host entry or a licence text, or when the web build's id (`apps/web/dist/build.json`, from `VITE_FDASH_BUILD`) differs from the core version
  (`--core-version`, the image's `FDASH_VERSION`, the desktop's root version), so a packaged
  app never suggests a reload against its own core. The runtime stage copies only that folder
  (31 MB on the `node:26-slim` base), listens on `0.0.0.0:8080`, sets `NODE_ENV=production` and has a health check on
  `/api/v1/health` with node's `fetch` (start period 30 s, start interval 1 s; a start takes about
  1.5 s).
- **Runtime bundles** (ADR-0009 amendment). What ships, in the image and in the desktop app, is one
  ES module per process instead of a `node_modules` tree: `tooling/docker/bundle-runtime.mjs`
  bundles the `tsc` output of each entry (server or desktop main and core, worker, plugin host)
  with its workspace and npm packages (Rolldown, the bundler inside Vite), not minified. Every entry
  stays its own file at the path `tsc` gives it, because the core forks the worker and the plugin
  host by path, recognises an orphaned worker by it (`findWorkerOrphans`) and grants plugin
  processes read access to the application folder (`hostReadPaths`). Files stay files where code
  reads them at run time: the web build, the built-in plugins and their WebAssembly modules, the
  Electron preload and jco's bindings generator, copied next to the plugin host's bundle
  (`dist/vendor/jco-transpile`), where a bundle finds it through its own version of
  `apps/plugin-host/src/wasm/jco-vendor.ts`. Development, tests and `pnpm dev` run the unbundled
  code; `plugin-bundled-host.process.test.ts` runs a JavaScript and a WebAssembly plugin in the
  bundled host with nothing else readable, `check-image.sh` covers the bundled server and worker,
  and the desktop end-to-end test runs against a packaged app. Sizes, startup and memory:
  docs/progress/m6-performance.md "Runtime bundles".
- Container user (brief 12, 13): `tooling/docker/entrypoint.sh` starts as root only to give the
  configuration folder to `PUID:PGID` (default 1000, the image's `node` user; only entries that do
  not belong to them; never the data roots) and then drops root with `setpriv` (no capabilities,
  no new privileges). Started with `--user` it runs the server unchanged. Workers and plugin hosts
  are forked by the server and inherit the user. The server is the main process: SIGTERM closes
  HTTP, mounts and plugin hosts and exits with 0; workers exit when their IPC channel closes, so
  running jobs become interrupted and are cleaned up and resumable at the next start.
- The image runs with a read-only root filesystem (`read_only: true`, `tmpfs: /tmp`): fdash writes
  only to `/config` and its roots.
- `.dockerignore` keeps the build context to the workspace sources: no `e2e`, `docs`, `deploy`,
  `spikes`, test output, preview data, `.env` files or keys.
- `deploy/`: the deployment example of the README (Caddy, Authelia forward authentication, fdash
  only on the `backend` network) and `deploy/verify.sh`, which builds the image and checks the stack
  end to end under a test domain.
- CI (`.github/workflows/ci.yml`): check, audit, test suites, timing tests, startup measurement
  (`pnpm measure:startup`, docs/testing.md "Startup measurement"), e2e; Docker build, build id check
  and `tooling/docker/check-image.sh` (size budget, the licence texts in the image, hardened start with PUID/PGID and with `--user`,
  owner of written files, clean `docker stop`).
- Core benchmark (`tooling/bench`, `pnpm bench:core`, docs/benchmarks.md): drives a core only
  through the contracts (HTTP, WebSocket) and samples the PSS, RSS and CPU of every process of its
  tree from `/proc`, so a different core implementation (ADR-0021) is measured unchanged; not a CI
  job, its smoke mode runs in the process suite.
- Releases (`.github/workflows/release.yml`, `docs/releasing.md`): a pushed `v<version>` tag builds
  and checks the image, then creates a draft release with notes from `tooling/release` (Node
  built-ins only: the tag against the root `package.json` version, Conventional Commits since the
  previous tag of the line, the API version, the image names). Publishing the draft builds amd64
  and arm64 and pushes Docker Hub `damson/fdash` and GHCR `ghcr.io/damesene/fdash` (the owner
  moves the repository to `fdash-app` before v0.9.0, docs/releasing.md). The root
  `package.json` `version` is the server line's release version; the image gets it as
  `FDASH_VERSION`. A pushed `desktop-v<version>` tag builds the desktop app (docs/releasing.md "Desktop line").
