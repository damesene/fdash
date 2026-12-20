# Architecture

Living overview of fdash, kept in sync with the code. Update it in the same change that alters the
architecture. The target design is `brief.md`; this file describes what exists.

## Current state (M2: read-only desktop UI)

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
(`If-Match`). Plans, jobs, the WebSocket, the mobile layout and plugins arrive in M3 to M5.

## Processes

```
browser ──HTTP /api/v1──▶ server (apps/server)        one process, the only writer of SQLite and JSON state
                            │  createCore()  ◀── ports, wired in main.ts (composition root)
                            │  Fastify transport (thin)
                            ├─MessageTransport──▶ worker (apps/worker)        one per running job (M3)
                            │                       └─MessageTransport──▶ plugin sandbox  only when the plan needs plugin code (M5)
                            └─MessageTransport──▶ plugin host (apps/plugin-host) one per plugin, --permission (M5)
```

- Every process link is a `MessageTransport` (ADR-0014): zod-validated JSON messages over fork IPC
  (`serialization: "json"`) plus raw binary streams on two extra pipes (fd 4 parent to child, fd 5
  child to parent; frames `[u32 streamId][u32 length][bytes]`, at most 1 MiB per frame, reading
  paused above 8 MiB buffered). `StreamTransport` implements it on both sides; the child connects
  with `connectToParent`. An architecture test forbids direct `process.send` and similar elsewhere.
- Children are started by `ForkProcessLauncher`: own process group on POSIX, killed with
  `kill(-pid)`, explicit environment. `ManagedProcess` is a `MessageTransport` plus `pid`, `onExit`
  and `kill`. A worker exits when its link disconnects (ADR-0002).
- Plugin hosts and plugin sandboxes run under the Node permission model (ADR-0003, ADR-0013). File
  content never goes through JSON messages: on-disk copies happen inside the worker, downloads and
  uploads stream over HTTP, plugin pages use capability URLs.

## Packages and dependencies

Dependencies point inwards and are enforced by dependency-cruiser (`tooling/architecture`), with one
generated violation test per forbidden pair or category.

| Package                           | Contains today                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `domain`                          | `Result`, `DomainError` codes, ids, `EntryName` (surrogate escape for invalid UTF-8), structured `VfsPath` with text form and `RootKey` (also in nested mounted roots), mount helpers (`mount.ts`), case-aware `pathKey` and `pathContains`, partial file names, `Root`, `Entry`, `Operation`, `Plan`, `PlanBuilder`, `PlanValidator`, `Job` and its state machine, `StepRef`, identity                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `application`                     | All ports (`src/ports/`, TSDoc with promises, errors and invariants, including `ApplicationLifecycle`, `PluginPackageManager`, `PluginHostPool`, `AccessPolicy`, `MessageTransport`), `createUseCases` with `ListRoots`, clipboard drafts (`use-cases/drafts.ts`: create, add, paste; a copy draft pastes as a new job each time, a cut draft becomes the job of its first paste), saved tab sets and bookmarks (`use-cases/user-data.ts`, announced as `tabSets.changed` and `bookmarks.changed`), the `JobCoordinator` (all job status changes, including submission, drafts, resume and removal; pure rules in `jobs/job-rules.ts`), `Maintenance` (plan sweep and job pruning), `IdempotencyCache`, `Revisioned` user data, the restart state model (`restart.ts`), the mount lifetime model and `RootResolver` (`mounts/`), provider detection, settings, job and plugin types; `testing` entry with in-memory fakes (VFS, root registry, repositories, plan store, worker pool, clock, ids, logger, identity, access policy, transport pair)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `contracts`                       | zod schemas (all convertible to JSON Schema, tested): structured paths and their text form, versions (`versioning.ts`), common types and error codes, entries, plans, jobs, settings, restart state (`system.ts`), HTTP route table (`routes`) (per-route body limit for plan and draft routes), WebSocket messages (including `job.removed`, `tabSets.changed`, `bookmarks.changed`), bookmarks, worker protocol, `fdash.yaml`; plugin manifest, handshake and capabilities, RPC, runtime interfaces, per-method iframe RPC (`FRAME_RPC`) and plugin DTOs as M5 drafts                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `adapters-node`                   | `loadConfig` (yaml plus `FDASH_*` overrides), `PinoLogger`, `SystemClock`, `UuidV7IdGenerator`, `SingleUserIdentityProvider`, `InProcessEventBus`, `LocalRootRegistry` with `LocalVfsProvider` (reads, and changes through `LocalMutations`; writable roots are probed for case, symlinks and modes at startup; moves between roots on one device are one rename), `ForkProcessLauncher`, `StreamTransport` and `connectToParent` (closing waits until queued messages are written), `ForkWorkerPool` (one worker per job; `SupervisedWorker`: heartbeat interval derived from the timeout, cancel escalation, partial files tracked per step and removed when a worker ends unfinished, completed steps paged on request, incompatible protocol reported as `UNSUPPORTED`; startup: orphans found through `/proc/<pid>/cmdline` and the `--fdash-job=<id>` marker are killed, partial files of interrupted jobs are removed by a `cleanup` worker in the background, and a resumed job waits for it through `GatedWorker`), plan and job event DTO mappers (`wire/`), `AllowAllAccessPolicy`, path DTO mapping (`wire/path-dto.ts`), `defineVersionedFormat`, per-user JSON state files through `PerUserJsonFile` (`JsonUserSettingsRepository`, `JsonTabSetRepository`, `JsonBookmarkRepository`: `users/<userId>/settings.json`, `tab-sets.json`, `bookmarks.json`), `ProcessExitLifecycle` (restart is exit code 75); the `./server` entry (`SqliteDatabase`, `SqliteJobRepository` with numbered schema migrations, `MemoryPlanStore`) is importable only by `apps/server` (rule `single-writer`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `job-runtime`                     | `WorkerRuntime` over `MessageTransport`: ready, validation, heartbeat, exit on disconnect, steps in batches, questions and answers, cancel; `executePlan` on the `RootRegistry` and `VfsProvider` ports: scan phase, free-space check, copy and move (partial files, merge into folders, one rename on one device, copy-verify-delete across devices), delete, mkdir, rename, writeFile, conflict policies, resume by step ref; completed steps arrive page by page before execution; a `cleanup` job removes partial files of interrupted jobs. Plugin tasks, plugin operations and paths inside archives answer `UNSUPPORTED` until M5                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `plugin-sdk`                      | `server` entry (runtime interface types) and `web` entry (iframe protocol types) with the API version (M5)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `web-core`                        | Pure frontend logic: `workspace/` (`workspace-state.ts`: state, actions and constructors; `workspace.ts`: the reducer; panels, tabs with history, cursor, selection, sort, view options, locks), `listing/` (rows of entries or roots, sorting, cursor moves, ranges, quick search), `keymap/` (canonical chords on physical keys, defaults, overrides, conflicts), `commands/` (registry, browse commands and file commands that request copy, move, rename, new folder, delete and upload, Copy to and Move to through the folder picker; `action-bar.ts` decides the bottom action bar's command ids and its More, Sort and Selection menus), `layout/` (layout policy with hysteresis 860/900/940 px and overrides, input policy, `DeviceSettings` with the `DeviceSettingsStore` port and its versioned stored form), `gestures/` (thresholds of brief 11.7 and a pure gesture tracker: edge exclusion, direction lock, long-press with slop, drag, pull to refresh, `canSwipeTabs`; `page-turn.ts` `pageAfterSwipe` with the page-turn thresholds), `targets/` (`resolveTransferTarget`: the other panel's active tab in the dual layout, "ask" in the single layout or when the other side shows no folder; `isWritableLocation`; `drag-drop.ts`: when a drag may start, its payload and the folder a drop target stands for), `clipboard/` (drafts read from the job list, New or Add choice, `CLIPBOARD_COMMANDS` calling the `ClipboardActions` interface the app wires to the core), `workspace/single-layout.ts` (one tab strip for both panels, pages with the phantom Bookmarks and New tab pages, pages to render, snapping), `listing/touch-interaction.ts` (icon taps toggle, other taps open, long-press selects or extends; selection mode is a non-empty selection; `backEndsSelection`), `listing/file-type.ts` (`entryIcon`), `listing/selection-info.ts` (`selectionInfo` for Properties), `gestures/pull-progress.ts` (the pull-to-refresh spinner's offset, rotation and phase), `jobs/` (the job list kept current by events, `job.removed` included; `job-questions.ts` picks the conflict question and job endings to announce; `job-commands.ts` `JOB_COMMANDS`), `commands/bar-items.ts` (`headerItems` and `functionKeyItems`: the command ids and labels every header and the function-key bar show), `commands/shell-commands.ts` (`bookmarks.show`, `settings.open`), `commands/tab-commands.ts` (tab and path bar menus: close others, duplicate, set as home, save and open tab sets, bookmarks, copy path), `user-data/` (bookmark list changes, tab set content and opening a set as `replaceTabs`), `names/edited-name.ts` (editing names reversibly), `errors/error-reason.ts` (error code to show), `commands/menus.ts` (from a menu state: the action bar items, built on `action-bar.ts`, and the command ids the tab, path, More, Sort and Selection menus list), `navigation/` (folder addresses `/?path=...`, the navigation timeline, `NavigationController`, `MemoryNavigationHistory`; see "Addresses and browser history"), `ports/` (`CoreClient`, `NavigationHistory`, `Platform` with `vibrate`, `coarsePointer`, `onCoarsePointerChange`, `history` and `copyText`), `sync/` (version check, event sequence) |
| `ui-kit`                          | Presentational components, props in and events out: `FileList` (virtualised listbox with `aria-activedescendant`), `TabStrip` (press, right-click menu and element refs for drop targets), `PathBar`, `FunctionKeyBar`, `ActionBar`, `ClipboardBar`, `Banner`, `StatusMessage`, `JobsDrawer`; `FileList` has a compact variant (two-line rows) and reports the pointer type of clicks; component tests with Testing Library by role                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `apps/server`                     | `core/bootstrap.ts` (`createCore`, transport-agnostic, builds the `JobCoordinator` and `Maintenance`), `core/maintenance-schedule.ts` (maintenance at startup and every 10 minutes), `transport/http` (contract-driven `registerRoute`, one error-to-status table, CSRF header and Origin check, SPA fallback; plan, job and clipboard draft routes; tab set and bookmark routes (`user-data-routes.ts`); the streaming upload in its own Fastify scope), `transport/ws` (`WS /api/v1/events`: Origin check before the upgrade, `hello` and `welcome` with the start id, `resync`, per-connection `seq`, events routed per user by `routeEvent`), `main.ts` (wires SQLite, the plan store, the forked worker pool and the per-user state files, each checked at startup)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `apps/worker`, `apps/plugin-host` | Process entry points                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `apps/web`                        | React SPA: `infrastructure/` (the only place with browser I/O: `HttpCoreClient` with idempotency keys, `BrowserEventStream` for `WS /api/v1/events` with backoff, `browserPlatform` for downloads, file picking, theme and key events, version watcher, chunk reload, `localDeviceSettings` (the `DeviceSettingsStore` on `localStorage`, memory fallback), `navigator.vibrate`, the clipboard API, the pointer media query and `BrowserNavigationHistory` (the History API, `location` and `popstate` as the `NavigationHistory` port) behind `Platform`), `features/` (TanStack Query hooks for panels, settings, jobs, tab sets and bookmarks, live events applied to the query cache, file actions that prepare and submit plans (the drop of a drag included), the workspace store, the keyboard hook, `clipboard/use-clipboard.ts` (`ClipboardActions` on the drafts API), `folder-picker/use-folder-picker.ts` (`pick()` resolves to the chosen folder or `null`), `layout/use-layout.ts` (measures the shell with `ResizeObserver` and applies the layout policy), `gestures/use-touch-gestures.ts` (touch events into the `web-core` gesture tracker), `gestures/use-pull-to-refresh.ts` (the spinner's state until the refreshed listing arrives), `drag/` (dnd-kit: mouse and long-press sensors, drop targets, `DragLayer`), `shell/` (the app shell's hooks: context and command runner, notices, quick search, panel signals and handlers, dialog actions, `use-navigation.ts` (creates and runs the navigation controller, selection back entry))), , `ui/` (app shell (shared state, the selection point), `layouts/` (the layout compositions, see "Layouts"), `DraftsBar`, the bookmarks view, folder picker, command menus (ui-kit `Menu`: tab, path, More, Sort, Selection), the Properties view (`info-sheet.tsx`, ui-kit `Modal`), clipboard choice and tab set name dialogs, jobs panel, modal dialogs (ui-kit `Dialog`) for settings (with this device's layout, input and density), file actions, conflicts and uploads), `i18n/` (i18next, English); `features/errors/error-text.ts` translates `errorReason` through `errors.*` keys; `infrastructure/ws-event-stream.ts` `eventsUrl` builds the event socket URL from the HTTP client's base URL; dialogs abort their `CoreClient` calls through `CallOptions.signal` when closed; component tests with Testing Library and happy-dom (`src/test-support/render.tsx`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |

## Request path (example: list roots; a listing goes the same way)

1. `RootsView` (React) asks `CoreClient.listRoots()` through TanStack Query.
2. `HttpCoreClient` calls `GET /api/v1/roots` and validates the body with `routes.listRoots.response`.
3. `registerRoute` resolves the identity (`IdentityProvider`), calls `ListRoots.execute(identity)`,
   maps domain `Root` to `RootDto` and validates the response against the same schema.
4. `ListRoots` reads `RootRegistry`; `LocalRootRegistry` holds roots from configuration. OS paths
   never leave the adapter.
5. A listing (`GET /fs/list?path=<encodeQuery of the text form, /media/a/b>`) is parsed strictly
   (`decodeQuery`, canonical `VfsPath.parseText`), then `ListDirectory` asks the `AccessPolicy`,
   resolves the provider through `RootResolver` and `LocalVfsProvider` lists by real path. File
   content is the only response that is not JSON: it streams from the provider straight into the
   HTTP response, opened only when the body is read.

## Boundaries and conventions

- Workspace packages export TypeScript source under the `@fdash/source` condition (Vitest, Vite,
  `node --conditions=@fdash/source` in development) and compiled `dist` for production (ADR-0009).
- Pure packages (`domain`, `application`, `web-core`) compile with `lib: es2024` and no host types, so
  any use of a host API is a compile error.
- Errors: domain `Result` values inside the core; one table maps error codes to HTTP statuses;
  a test asserts the domain and contract error code lists are identical.
- Every HTTP response carries `x-fdash-api-version` and `x-fdash-build`; the client reloads on an
  incompatible API major version (ADR-0015).
- Mutating routes accept `Idempotency-Key`; `registerRoute` replays the stored outcome of a repeat
  (ADR-0017). Every use case checks `AccessPolicy` (ADR-0016).
- Paths cross HTTP as structured DTOs in bodies and as escaped text in query strings; mapping is in
  the server mappers and `adapters-node/src/wire`.
- Mutating HTTP routes require `X-Fdash: 1` and a matching `Origin` (the full origin of
  `server.publicUrl`, or the `Host` header when unset). `/health` resolves no identity.
- Tests write scratch files under `.test-tmp/` in the repository, not the OS temp directory (which can
  be memory-backed).

## Plugin lifecycle and restart

Installing, upgrading and removing plugins are staged by `PluginPackageManager` and applied at the
next start; enabling and disabling are immediate (ADR-0012). A restart follows the pure state model
`idle`, `scheduled` (mode `afterJobs`, holds queued jobs, cancellable), `restarting`, and ends in
`ApplicationLifecycle.restart()`: the Node adapter exits with code 75 and Docker's
`restart: unless-stopped` starts the container again. Clients compare `startId` after reconnecting.
The coordinators that drive this arrive with jobs (M3) and plugins (M5).

## Mounted roots and plugin operations

An archive opened as a folder is a mounted root: a path inside it carries `mount { source,
providerId }` (text `/media/a.zip//acme-zip.zip:/dir`, ADR-0004), so paths in tabs and jobs recreate
it after a restart. Enter mounts a file only when its extension matches a provider (confirmed by a
declared signature); signature-only matches are offered under "Open as" (`detectVfsProviders`).
Watching inside a mount watches the outermost source file; a change closes the mount. `RootResolver` (application) reaches configured roots through `RootRegistry` and opens
mounts through the `PluginVfsProviderFactory` port; the pure mount table keeps them open while a
client, a job or a nested mount holds them. A `pluginOperation` plan step lets plugin code write
only its declared outputs (declared `file` or `directory` in the manifest) through core streams into
partial files, each finalised with `outputDone` (ADR-0003). In a job, plugin code runs in a plugin
sandbox process started by the worker (ADR-0013). Plugin UI is a plain HTML page in a sandboxed
iframe that talks to fdash only through validated `postMessage` RPC (`FRAME_RPC`) and reads files
through short-lived capability URLs. Plugins and fdash negotiate capabilities in a handshake
(ADR-0020). The adapters (plugin host provider factory, sandbox, frame host) arrive in M5.

## Stored state

Every stored JSON format has a `schemaVersion` and migrations (`defineVersionedFormat`, ADR-0018);
`fdash.yaml` has `version: 1`. User settings, tab sets (one revision per set, taken from a counter
per user file so it never repeats after a delete; at most 200 sets of 50 tabs per panel) and the
bookmark list carry a revision, and a stale change fails with `CONFLICT` (ADR-0019). Per user, they
live in `/config/users/<userId>/settings.json`, `tab-sets.json` and `bookmarks.json`; an invalid file
stops startup. Clipboard drafts are jobs with status `draft` in SQLite (at most 50,000 sources, a cut
only on writable roots) and expire after `jobs.draftExpiryHours`: `Maintenance` asks the
`JobCoordinator` (`expireDrafts`), which removes them on its chain and publishes `job.removed`;
`JobRepository.prune` removes finished jobs only. Interrupted jobs that cannot be decoded are
`notResumable`. A resumed job that waits for the startup cleanup stays `running` with
`progress.waiting` set (live only, never stored).

## PWA (M4)

- `apps/web/public/manifest.webmanifest` (linked from `index.html`) names the app, its icons
  (`public/icons/`, SVG plus PNG 192 and 512, one maskable) and a `share_target` (multipart POST of
  `files` to `/share-target`).
- The service worker is `apps/web/src/infrastructure/service-worker/service-worker.ts`, built by the
  `fdash-service-worker` plugin in `apps/web/vite.config.ts` after the app as one self-contained
  classic script, `dist/sw.js`, with the list of the build's hashed files baked in (so `sw.js`
  changes with every build). Its decisions are pure functions in `sw-routing.ts`.
- Strategies: page loads network first, the cached `index.html` only when the network fails;
  `/assets/*` cache first (hashed, immutable); other app files (manifest, icons) network first;
  `/api` (HTTP and WebSocket) and every non-GET request except the share target are never
  intercepted. The shell cache is named after `VITE_FDASH_BUILD`; a new worker installs with
  `skipWaiting`, claims open pages and deletes the other builds' shell caches, so it never holds a
  new version back.
- Registration (`infrastructure/service-worker-registration.ts`) runs after `load`, only in a
  production build in a secure context; failure is ignored and the app works without the worker.
- Share target: the worker stores the shared files in the `fdash-share` Cache Storage cache and
  redirects to `/?share=<id>`. The app reads them through the `SharedFilesSource` port
  (`web-core`, on `Platform.sharedFiles`; browser adapter `infrastructure/shared-files.ts`) and
  `useShareTarget` asks for a folder and uploads through the normal upload path
  (`useFileActions().upload`). `AppShell` passes the folder picker as `askFolder`
  (`useFolderPicker().pick`, only writable folders can be chosen) in both layouts; cancelling it
  discards the share. Shares never taken are dropped after a day.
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
  in the active panel once, and is the only source of back entries (`pushBackEntry`).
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
exclusion, long-press, pull to refresh); taps are clicks with pointer type `touch`. Drag and drop
(dnd-kit) ends in a `drop` file action that asks "Copy here" or "Move here". The page itself never
scrolls: only lists, tab strips, dialogs and the jobs drawer do (`docs/testing.md`).

**One selection point.** `AppShell` holds what every layout shares (workspace store, core data,
command registry and runner, dialogs, menus, the drag layer, the jobs drawer) and is the only
component that knows which layout is shown: it renders the composition `LAYOUTS`
(`apps/web/src/ui/layouts/layouts.ts`) maps the layout to. Each composition is a complete screen
with its own header, file panels and bottom bar, built from ui-kit primitives:

```
apps/web/src/ui/
  app-shell.tsx              shared state and hooks; LAYOUTS[layout] is the only layout branch
  layouts/
    layouts.ts               the selection point: layout id -> composition
    layout-props.ts          LayoutProps: header, workspace and bar models, the frame's slots
    shell-frame.tsx          ShellFrame: header, notices, drag layer, jobs drawer, bar, in order
    header-actions.ts        headerItems (web-core) with labels, icons, the jobs count
    header-notices.tsx       notice and reconnecting, shared by the headers
    app-icon.ts              the app icon the headers show (the generated favicon)
    dual/                    DualLayout = DesktopHeader + two Panels + FunctionKeys
    single/                  SingleLayout = PhoneHeader + SingleWorkspace (tab strip, path bar,
                             Pager with single-pages.tsx) + PhoneActionBar (action-bar-buttons.ts:
                             actionBarItems with icons)
```

What a header or bar offers is data from web-core (`headerItems`, `functionKeyItems`,
`actionBarItems`); a new header action is one entry in `bar-items.ts` that every header draws in
its own way, and clicks run commands by id. A new layout is a new folder under `layouts/` and one
entry in `LAYOUTS`. Layout-dependent behaviour (tab walking, transfer targets, back ending
selection) is decided in web-core from the layout in the command context, not in components.
Input type changes styles through `fine:`/`coarse:` tokens; where it changes the element (`Modal`,
`Menu`) or a number (the virtualised list's row height) the choice sits in one ui-kit primitive.
`tooling/architecture/src/layout-selection.test.ts` enforces this: no file but the allow-listed
selection point and policy files reads the layout or compares with a layout name, a layout's
folder is imported only by `layouts.ts`, and the input type is read in JavaScript only in the
listed ui-kit primitives (`useInputDensity` is not exported).

**Phone UI** (after MiXplorer, owner decision 2026-12-20): two-line rows with a type icon chosen by
`web-core/listing/file-type.ts` (`entryIcon`), the name, `date | size` and a folder's item count
(`childCount` from the core). A tap on the icon toggles the row (`tapRowIcon`), a tap elsewhere
opens it (`tapRow`), a long-press selects or extends (`longPressRow`). The action bar (`ActionBar`,
items from `web-core/commands/action-bar.ts`) is a row of icon buttons named by their commands; in
selection mode it starts with Done and the selected count over the size (`selectionSummary`),
which opens the selection menu. Properties (`selection.info`) shows `selectionInfo` in a `Modal`
(a sheet on touch).
The breadcrumb row reads like the path, `/media/Deep/level 1` (the roots crumb is the leading `/`, named "Roots"; copying all crumbs gives the exact text form; in both layouts) and a ⋮ path menu. Pull to refresh is a
spinner (`PullIndicator`) driven by `web-core/gestures/pull-progress.ts` and the listing query's
fetching state (`usePullToRefresh`).

## Styling (M4)

Brief stack: Tailwind CSS v4 (`@tailwindcss/vite` in `apps/web`) and Radix primitives in the
shadcn/ui style, all in `ui-kit`.

- **Styles live in the components** as Tailwind classes in JSX, composed with `cn()` (`clsx` and
  `tailwind-merge`) and `class-variance-authority` variants. There are no per-component or global
  style files.
- **One style file**, `packages/ui-kit/src/theme.css` (exported as `@fdash/ui-kit/theme.css`,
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
    `--fd-accent-fg`, `--fd-danger`, `--fd-danger-fg`; `--fd-notice-bg`, `--fd-clipboard-bg`,
    `--fd-folder-icon-fill`; screen areas top to bottom `--fd-header-bg`, `--fd-tabs-bg`,
    `--fd-tab-active-bg` (= `--fd-list-bg`, the active tab joins its panel), `--fd-pathbar-bg`,
    `--fd-pathbar-active-bg` (accent tint in the active panel), `--fd-columns-bg`,
    `--fd-columns-hover-bg`, `--fd-columns-sort-fg` (the sorted column), `--fd-list-bg`,
    `--fd-statusbar-bg` (= `--fd-header-bg`, status lines and the function-key or action bar); row
    states `--fd-selected-fg`, `--fd-selected-bg`, `--fd-cursor-outline`,
    `--fd-cursor-inactive-outline`, `--fd-drop-outline`.

  Type `--fd-font-sans`, `--fd-font-mono`, `--fd-font-size`; spacing unit `--fd-space`; radii
  `--fd-radius-sm|md|lg`; density `--fd-control-height`, `--fd-row-height`, `--fd-row2-height`,
  `--fd-row-icon-size`, `--fd-row-icon-hit`, `--fd-name-size`, `--fd-meta-size`, `--fd-icon-size`,
  `--fd-app-icon-size`, `--fd-bar-height`, `--fd-strip-height`, `--fd-hit-area`,
  `--fd-control-gap`. Tailwind maps them to utilities (`bg-list-bg`, `text-muted-fg`,
  `border-border`, `h-control`, `h-row`, `h-bar`, `size-app-icon`, `text-name`, `rounded-md`,
  `p-2` = 2 x `--fd-space`); its default palette is removed.
- **Row states** (Total Commander style, owner 2026-12-20): a selected details row is drawn in
  `--fd-selected-fg`, never bold and with no fill; a selected two-line (phone) row gets
  `--fd-selected-bg`. The cursor is a 1 px outline inside the row with no fill, so the selection
  stays visible under it: solid `--fd-cursor-outline` (accent) in the active panel, dashed
  `--fd-cursor-inactive-outline` (muted) in the other one; it follows the panel's activity, not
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
  (label required; tooltip on hover or a held touch), `Icon` (the lucide icons by name),
  `AppIcon` (the app icon in the headers), `Dialog` with `DialogActions` (modal, title
  required), `Sheet` (bottom sheet), `Modal` (`Sheet` on coarse input, `Dialog` on fine), `Menu`
  (sheet on coarse, dropdown or dialog on fine), `Toolbar` with `ToolbarButton`, `ToolbarItem` and
  `ToolbarSeparator` (roving focus), form controls `Input`, `Select`, `Checkbox`, `Field`,
  `FieldGroup`, `FormError`, `ChoiceList`, and `PullIndicator`. The app's components
  (`FileList` with `FileRow`, `ActionBar`, `FunctionKeyBar`, `TabStrip`, `PathBar`, ...) are built
  from them. Apps build their UI from these, so a change is made once.
- **Enforced** by `tooling/architecture/src/styling.test.ts` (one style file, no class selectors
  in it, inline styles only for custom properties, no hard-coded colours or pixel sizes in
  arbitrary values), `theme-tokens.test.ts` (no palette use outside `theme.css`, utilities named
  like their semantic token, literals only in the palette, contrast) and an ESLint rule banning raw `<button>`, `<dialog>`, `input type=button`
  and `role="menu"` in apps/web. `theme.css` imports Tailwind with its preflight.

## UI tests

End-to-end specs use page objects in `e2e/pages/` only; selectors are roles, accessible names and
documented `data-testid` values (`docs/testing.md`), enforced by ESLint and a registry test.
`desktop-*` specs run on the desktop profile, `mobile-*` specs on the Android profile with real
touch input over CDP.

## Build and delivery

- `pnpm check`: `tsc -b`, Biome, ESLint (type-aware rules), dependency-cruiser, Knip, Vitest
  (about 15 s locally).
- `pnpm test:e2e`: Playwright, Chromium desktop and Pixel 7 profiles, against the server started from
  source serving the built SPA.
- `pnpm build`: `tsc -b` then Vite for the web app.
- `Dockerfile`: multi-stage on `node:26-slim`; runtime stage holds compiled code and production
  dependencies, runs as `node`, listens on `0.0.0.0:8080`, has a health check.
- CI (`.github/workflows/ci.yml`): check, audit, e2e; Docker build plus health request.
