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

| Package                           | Contains today                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `domain`                          | `Result`, `DomainError` codes, ids, `EntryName` (surrogate escape for invalid UTF-8), structured `VfsPath` with text form and `RootKey` (also in nested mounted roots), mount helpers (`mount.ts`), case-aware `pathKey` and `pathContains`, partial file names, `Root`, `Entry`, `Operation`, `Plan`, `PlanBuilder`, `PlanValidator`, `Job` and its state machine, `StepRef`, identity                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `application`                     | All ports (`src/ports/`, TSDoc with promises, errors and invariants, including `ApplicationLifecycle`, `PluginPackageManager`, `PluginHostPool`, `AccessPolicy`, `MessageTransport`), `createUseCases` with `ListRoots`, clipboard drafts (`use-cases/drafts.ts`: create, add, paste; a copy draft pastes as a new job each time, a cut draft becomes the job of its first paste), saved tab sets and bookmarks (`use-cases/user-data.ts`, announced as `tabSets.changed` and `bookmarks.changed`), the `JobCoordinator` (all job status changes, including submission, drafts, resume and removal; pure rules in `jobs/job-rules.ts`), `Maintenance` (plan sweep and job pruning), `IdempotencyCache`, `Revisioned` user data, the restart state model (`restart.ts`), the mount lifetime model and `RootResolver` (`mounts/`), provider detection, settings, job and plugin types; `testing` entry with in-memory fakes (VFS, root registry, repositories, plan store, worker pool, clock, ids, logger, identity, access policy, transport pair)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `contracts`                       | zod schemas (all convertible to JSON Schema, tested): structured paths and their text form, versions (`versioning.ts`), common types and error codes, entries, plans, jobs, settings, restart state (`system.ts`), HTTP route table (`routes`) (per-route body limit for plan and draft routes), WebSocket messages (including `job.removed`, `tabSets.changed`, `bookmarks.changed`), bookmarks, worker protocol, `fdash.yaml`; plugin manifest, handshake and capabilities, RPC, runtime interfaces, per-method iframe RPC (`FRAME_RPC`) and plugin DTOs as M5 drafts                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `adapters-node`                   | `loadConfig` (yaml plus `FDASH_*` overrides), `PinoLogger`, `SystemClock`, `UuidV7IdGenerator`, `SingleUserIdentityProvider`, `InProcessEventBus`, `LocalRootRegistry` with `LocalVfsProvider` (reads, and changes through `LocalMutations`; writable roots are probed for case, symlinks and modes at startup; moves between roots on one device are one rename), `ForkProcessLauncher`, `StreamTransport` and `connectToParent` (closing waits until queued messages are written), `ForkWorkerPool` (one worker per job; `SupervisedWorker`: heartbeat interval derived from the timeout, cancel escalation, partial files tracked per step and removed when a worker ends unfinished, completed steps paged on request, incompatible protocol reported as `UNSUPPORTED`; startup: orphans found through `/proc/<pid>/cmdline` and the `--fdash-job=<id>` marker are killed, partial files of interrupted jobs are removed by a `cleanup` worker in the background, and a resumed job waits for it through `GatedWorker`), plan and job event DTO mappers (`wire/`), `AllowAllAccessPolicy`, path DTO mapping (`wire/path-dto.ts`), `defineVersionedFormat`, per-user JSON state files through `PerUserJsonFile` (`JsonUserSettingsRepository`, `JsonTabSetRepository`, `JsonBookmarkRepository`: `users/<userId>/settings.json`, `tab-sets.json`, `bookmarks.json`), `ProcessExitLifecycle` (restart is exit code 75); the `./server` entry (`SqliteDatabase`, `SqliteJobRepository` with numbered schema migrations, `MemoryPlanStore`) is importable only by `apps/server` (rule `single-writer`)                                                                                                                                                                                                                                            |
| `job-runtime`                     | `WorkerRuntime` over `MessageTransport`: ready, validation, heartbeat, exit on disconnect, steps in batches, questions and answers, cancel; `executePlan` on the `RootRegistry` and `VfsProvider` ports: scan phase, free-space check, copy and move (partial files, merge into folders, one rename on one device, copy-verify-delete across devices), delete, mkdir, rename, writeFile, conflict policies, resume by step ref; completed steps arrive page by page before execution; a `cleanup` job removes partial files of interrupted jobs. Plugin tasks, plugin operations and paths inside archives answer `UNSUPPORTED` until M5                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `plugin-sdk`                      | `server` entry (runtime interface types) and `web` entry (iframe protocol types) with the API version (M5)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `web-core`                        | Pure frontend logic: `workspace/` (panels, tabs with history, cursor, selection, sort, view options, locks), `listing/` (rows of entries or roots, sorting, cursor moves, ranges, quick search), `keymap/` (canonical chords on physical keys, defaults, overrides, conflicts), `commands/` (registry, browse commands and file commands that request copy, move, rename, new folder, delete and upload, Copy to and Move to through the folder picker; `action-bar.ts` decides the bottom action bar's command ids and its More and Sort and view menus), `layout/` (layout policy with hysteresis 860/900/940 px and overrides, input policy, `DeviceSettings` with the `DeviceSettingsStore` port and its versioned stored form), `gestures/` (thresholds of brief 11.7 and a pure gesture tracker: edge exclusion, direction lock, long-press with slop, drag, pull to refresh, `canSwipeTabs`), `targets/` (`resolveTransferTarget`: the other panel's active tab in the dual layout, "ask" in the single layout or when the other side shows no folder), `clipboard/` (drafts read from the job list, New or Add choice, `CLIPBOARD_COMMANDS` calling the `ClipboardActions` interface the app wires to the core), `workspace/single-layout.ts` (one tab strip for both panels, pages with the phantom Bookmarks and New tab pages, pages to render, snapping), `listing/touch-interaction.ts` (tap and long-press selection; selection mode is a non-empty selection), `jobs/` (the job list kept current by events, `job.removed` included; `job-questions.ts` picks the conflict question and job endings to announce; `job-commands.ts` `JOB_COMMANDS`), `names/edited-name.ts` (editing names reversibly), `errors/error-reason.ts` (error code to show), `ports/` (`CoreClient`, `Platform`), `sync/` (version check, event sequence) |
| `ui-kit`                          | Presentational components, props in and events out: `FileList` (virtualised listbox with `aria-activedescendant`), `TabStrip`, `PathBar`, `FunctionKeyBar`, `Banner`, `StatusMessage`, `JobsDrawer`; component tests with Testing Library by role                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `apps/server`                     | `core/bootstrap.ts` (`createCore`, transport-agnostic, builds the `JobCoordinator` and `Maintenance`), `core/maintenance-schedule.ts` (maintenance at startup and every 10 minutes), `transport/http` (contract-driven `registerRoute`, one error-to-status table, CSRF header and Origin check, SPA fallback; plan, job and clipboard draft routes; tab set and bookmark routes (`user-data-routes.ts`); the streaming upload in its own Fastify scope), `transport/ws` (`WS /api/v1/events`: Origin check before the upgrade, `hello` and `welcome` with the start id, `resync`, per-connection `seq`, events routed per user by `routeEvent`), `main.ts` (wires SQLite, the plan store, the forked worker pool and the per-user state files, each checked at startup)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `apps/worker`, `apps/plugin-host` | Process entry points                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `apps/web`                        | React SPA: `infrastructure/` (the only place with browser I/O: `HttpCoreClient` with idempotency keys, `BrowserEventStream` for `WS /api/v1/events` with backoff, `browserPlatform` for downloads, file picking, theme and key events, version watcher, chunk reload), `features/` (TanStack Query hooks for panels, settings and jobs, live events applied to the query cache, file actions that prepare and submit plans, the workspace store, the keyboard hook), `ui/` (app shell and header, panel, jobs panel, modal dialogs for settings, file actions, conflicts and uploads), `i18n/` (i18next, English); `features/errors/error-text.ts` translates `errorReason` through `errors.*` keys; `infrastructure/ws-event-stream.ts` `eventsUrl` builds the event socket URL from the HTTP client's base URL; dialogs abort their `CoreClient` calls through `CallOptions.signal` when closed; component tests with Testing Library and happy-dom (`src/test-support/render.tsx`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |

## Request path (example: list roots; a listing goes the same way)

1. `RootsView` (React) asks `CoreClient.listRoots()` through TanStack Query.
2. `HttpCoreClient` calls `GET /api/v1/roots` and validates the body with `routes.listRoots.response`.
3. `registerRoute` resolves the identity (`IdentityProvider`), calls `ListRoots.execute(identity)`,
   maps domain `Root` to `RootDto` and validates the response against the same schema.
4. `ListRoots` reads `RootRegistry`; `LocalRootRegistry` holds roots from configuration. OS paths
   never leave the adapter.
5. A listing (`GET /fs/list?path=<encodeQuery of the text form>`) is parsed strictly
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
providerId }` (text `media:/a.zip//acme-zip.zip:/dir`, ADR-0004), so paths in tabs and jobs recreate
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
`fdash.yaml` has `version: 1`. User settings, tab sets (one revision per set) and the bookmark list
carry a revision, and a stale change fails with `CONFLICT` (ADR-0019). Per user, they live in
`/config/users/<userId>/settings.json`, `tab-sets.json` and `bookmarks.json`; an invalid file stops
startup. Clipboard drafts are jobs with status `draft` in SQLite and expire after
`jobs.draftExpiryHours`. Interrupted jobs that cannot be decoded are `notResumable`.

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
  (`useFileActions().upload`). Until the folder picker exists, `ShareTargetPrompt` offers the
  active tab's folder after a confirmation. Shares never taken are dropped after a day.
- The server sends `Cache-Control: no-cache` for the page (also the SPA fallback), `sw.js`, the
  manifest and icons, and `public, max-age=31536000, immutable` for `/assets/*`.

## UI tests

End-to-end specs use page objects in `e2e/pages/` only; selectors are roles, accessible names and
documented `data-testid` values (`docs/testing.md`), enforced by ESLint and a registry test.

## Build and delivery

- `pnpm check`: `tsc -b`, Biome, ESLint (type-aware rules), dependency-cruiser, Knip, Vitest
  (about 15 s locally).
- `pnpm test:e2e`: Playwright, Chromium desktop and Pixel 7 profiles, against the server started from
  source serving the built SPA.
- `pnpm build`: `tsc -b` then Vite for the web app.
- `Dockerfile`: multi-stage on `node:26-slim`; runtime stage holds compiled code and production
  dependencies, runs as `node`, listens on `0.0.0.0:8080`, has a health check.
- CI (`.github/workflows/ci.yml`): check, audit, e2e; Docker build plus health request.
