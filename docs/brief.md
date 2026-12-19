# fdash: Implementation Brief (v1)

**Audience:** an AI coding agent or developer starting from an empty repository with no prior context.
**Status:** approved plan, 2026-12-19. Revised 2026-12-19 after the phase A review (English-only UI, Chromium-only end-to-end tests, Biome plus type-aware ESLint, Knip, `server.host`, job coordination in the application layer); see `docs/decisions-log.md`.
**Language:** code, comments, documentation and commit messages are in English. The UI ships in English only (all strings still go through i18next, so languages can be added later).

## How to use this document

1. Read the whole document before writing any code.
2. Implement milestone by milestone (section 16). Do not start a milestone until the previous one meets its acceptance criteria and `pnpm check` passes.
3. Sections 2, 4 and 15 are hard constraints. If you believe one of them is wrong, do not silently deviate. Write a proposed ADR in `docs/adr/` that explains the problem and the alternative, then keep following the brief until a human decides.
4. In milestone M0, copy the hard constraints into `AGENTS.md` (and create a `CLAUDE.md` that only says "Read AGENTS.md") so they are always in your context.
5. When something is not specified, choose the simplest option that keeps the architecture rules intact and record the decision in `docs/decisions-log.md` (one line per decision, with date and reason).
6. Place this file in the repository as `docs/brief.md`.

## 0. Summary

- fdash ("file dash") is a self-hosted web file manager that runs in a Docker container and is used from a browser on desktop and on mobile.
- Wide screens: two panels side by side, each with tabs, fully keyboard driven (Total Commander style).
- Narrow screens: one panel with swipeable tabs and touch gestures (MiXplorer style).
- TypeScript everywhere: Node.js + Fastify backend, React + Vite frontend, SQLite, pnpm monorepo.
- Every file operation that can take time runs as a **background job in its own OS process**, independent of the UI, isolated from failures and cancellable at any time.
- Extensible by **plugins** that can be installed and removed at runtime without rebuilding the app. Plugin code never runs inside the main server process and never mutates the filesystem directly.
- Clean (hexagonal) architecture with **enforced** dependency rules.
- **Priority is the web application.** A desktop application built with Electron is a future vision, not part of v1, but the architecture and the plugin system must already work unchanged in both deployments (section 14).

---

## 1. Product

### 1.1 What fdash is

A file manager for one person or household administering their own server or NAS, for example a media library on mounted volumes. It replaces SSH sessions and generic web file browsers with a fast, keyboard-friendly two-panel tool that also works well on a phone, and it can be extended with plugins that automate file organisation.

### 1.2 v1 user stories

1. Browse configured root folders (mounted Docker volumes) in two panels, each panel with tabs.
2. Work entirely with the keyboard (Total Commander style) or with the mouse.
3. Select files: single, toggle, range, all, by pattern.
4. Copy, move, rename, delete and create folders, with progress, cancellation and conflict resolution.
5. Close the browser while jobs run, come back later (from any device) and see their state.
6. On a phone: one panel, switch tabs by swiping anywhere on the list, create a new tab by swiping past the last tab, select by long-press, copy or move between tabs with a clipboard or by dragging the selection onto a tab.
7. View text and image files (F3) through built-in plugins.
8. Upload files from the device and download single files.
9. Install, upgrade and remove plugins from the UI without rebuilding the application (the change takes effect after a controlled restart of the server); enable and disable plugins without a restart.
10. Access fdash through a reverse proxy protected by Authelia. fdash v1 has no authentication of its own and works with a single built-in user.

### 1.3 Non-goals for v1

- Dashboards, statistics or charts. fdash is a file manager, not a dashboard.
- Authentication, multiple users and per-user permissions. v1 has exactly one hard-coded user, but the architecture must support several identities later (section 12).
- Remote storage providers (SFTP, S3, SMB). The architecture must allow them later (section 5.1).
- Sync, versioning, office document editing, media streaming beyond simple preview.
- Trash, undo history, thumbnails, folder download as zip.
- An archive plugin (browse, copy out, pack, unpack). It comes after v1, but the core and the SDK must support it without core changes (sections 5.1, 5.3, 8.12).
- The desktop application itself (but see section 14: the design must allow it).
- The movie organizer plugin (but see section 8.11: the SDK must be able to support it).

---

## 2. Architectural principles (hard constraints)

1. **Dependency rule.** Dependencies point inwards: apps → adapters → application → domain. Domain and application contain no framework, no I/O, no Node built-ins, no DOM, no React, no zod.
2. **Ports and adapters.** Every interaction with the outside world (filesystem, database, processes, network, clock, randomness, browser APIs) goes through an interface (port) defined in an inner layer and implemented in an outer layer.
3. **Every long or risky operation is a job in its own OS process.** The server process never does bulk file I/O. A crash, hang or memory blow-up in one job must not affect the server, the UI or other jobs, and every job must be killable.
4. **Plan, then execute.** Every filesystem mutation is described first as a `Plan` (a list of `Operation`s), validated by the core, optionally previewed by the user, and only then executed by the core job runtime. Plugins produce plans; they never mutate files themselves.
5. **One writer to persistent state.** Only the server process opens SQLite and writes the JSON state files. Workers and plugin hosts report through IPC.
6. **Contracts are shared and validated.** Every wire format (HTTP, WebSocket, worker IPC, plugin RPC, plugin manifest, configuration) is a zod schema in `@fdash/contracts` and is validated on both sides.
7. **Commands, not handlers in components.** User actions are commands with ids, resolved and executed by frontend application logic, never implemented inside React components.
8. **Layout is presentation, state is model.** Panels, tabs, selection and cursor live in a pure model. One panel or two panels is only a rendering decision.
9. **Plugins depend only on the SDK.** The SDK is the only public extension API and is versioned with semver.
10. **Fail loudly at boundaries.** Invalid external input is rejected with a typed error at the boundary. Inside the core, expected failures are values (`Result`), not exceptions.
11. **Testable by construction.** Every use case must be testable with in-memory adapters, without processes, network or disk.

---

## 3. Technology stack

Use the latest stable version of each tool at the time of M0, pin exact versions through the lockfile and record them in ADR-0001.

| Area | Choice | Why |
|---|---|---|
| Language | TypeScript, `strict` | One language for core, workers, plugins and UI. Types give fast feedback to agents. |
| Runtime | Node.js, current LTS | Reliable `child_process` with IPC, mature ecosystem, permission model for plugin processes. |
| Monorepo | pnpm workspaces + Turborepo | Fast installs, task caching, simple setup. |
| Validation | zod | One schema gives runtime validation and static types for every boundary. |
| HTTP server | Fastify + `@fastify/websocket` + `fastify-type-provider-zod` | Fast, good TypeScript support, zod integration, thin layer at the edge. |
| Dependency injection | Manual composition root (constructor or factory injection) | No decorators or framework coupling; wiring stays explicit. |
| Persistence | SQLite through Node's built-in `node:sqlite` (jobs, steps, logs, plugin key-value data) plus atomic JSON files (settings, tab sets, plugin state) and an in-memory plan store (section 10) | No extra service, transactions where they matter, readable files where they suffice, no native addon. |
| Worker IPC | `child_process.fork` IPC channel, zod-validated messages | Process isolation with a typed protocol. |
| Plugin RPC | JSON-RPC 2.0 over the IPC channel (`vscode-jsonrpc` or a thin own implementation) | Proven model (VS Code extension host, language servers). |
| Filesystem watching | chokidar | Mature, works on mounted volumes. |
| Logging | pino (JSON to stdout) | Structured logs; worker and plugin logs are forwarded and tagged. |
| Frontend | React + Vite | Largest ecosystem, well known to agents. Plugin UI does not depend on it (sandboxed iframes, section 8.7). |
| Server state | TanStack Query | Caching of listings and jobs; WebSocket events only invalidate queries. |
| Client state | Zustand, as a thin adapter around pure reducers from `@fdash/web-core` | Logic stays testable without React. |
| Long lists | TanStack Virtual | Smooth scrolling in folders with tens of thousands of entries. |
| UI components | shadcn/ui (Radix) + Tailwind CSS | Accessible, keyboard-friendly primitives; component code lives in the repo. |
| Drag and drop | dnd-kit (pointer and touch sensors) | Native HTML5 drag and drop does not work on touch devices. |
| i18n | i18next | All UI strings go through it; English is the only shipped locale in v1, so adding a language later needs no refactoring. |
| Tests | Vitest, memfs, fast-check, Testing Library, Playwright (Chromium only) | Unit, property, integration and end-to-end (desktop and Android emulation). |
| Lint and format | Biome (formatter and general lint rules) + ESLint with a small set of type-aware typescript-eslint rules | Biome keeps formatting and most linting fast; ESLint keeps the checks that need the TypeScript compiler (`no-floating-promises`, `no-misused-promises`, `switch-exhaustiveness-check`). |
| Unused code | Knip | Unused files, exports and dependencies across the workspace. |
| Architecture checks | dependency-cruiser | Dependency rules enforced in CI, not only documented. |
| Bundling | tsup (packages, workers, plugins), Vite (web) | Fast ESM bundles. |
| Container | `node:<LTS>-slim` (Debian), multi-stage build | glibc-based image avoids musl surprises with any native dependency. |

Rejected alternatives (do not reopen without an ADR): NestJS (decorators couple the domain to the framework), Redis/BullMQ (extra service, cannot reliably stop a running job), `worker_threads` for jobs (a native crash or out-of-memory kills the whole process), NoSQL databases (we need transactions and simple queries; SQLite JSON columns cover flexible data), Alpine images (musl issues with native modules).

---

## 4. Repository layout and dependency rules (hard constraints)

```
fdash/
  apps/
    server/          Composition root: config, core bootstrap, HTTP/WS transport, job supervisor, plugin manager, static web assets
    worker/          Entry point of a job worker process
    plugin-host/     Entry point of a plugin host process
    web/             React single-page app (UI layer and browser adapters), PWA
  packages/
    domain/          Entities, value objects, domain services, domain errors. Pure TypeScript.
    application/     Use cases and port interfaces. Pure TypeScript.
    contracts/       zod schemas for every wire format (HTTP, WebSocket, worker IPC, plugin RPC, plugin manifest, config)
    adapters-node/   Node.js implementations of application ports (local VFS, SQLite, processes, watcher, clock, ids, logger, HTTP client)
    job-runtime/     Code executed inside worker processes: step executors, IPC client, plugin task runner
    plugin-sdk/      Public semver-versioned API for plugin authors, entry points `server` and `web`
    web-core/        Frontend model and logic without React: workspace, commands, keymap, target resolution, gestures config, CoreClient port
    ui-kit/          Presentational React components (props in, events out; no data fetching, no business logic)
  plugins/           Built-in plugins, same format and SDK as external plugins
  templates/plugin/  Template for new plugins (build config, manifest, tests)
  tooling/           Shared tsconfig, Biome, ESLint and dependency-cruiser configs
  docs/
    brief.md         This document
    architecture.md  Living overview, kept in sync with the code
    adr/             Architecture decision records
    decisions-log.md Small decisions, one line each
  AGENTS.md          Hard rules for coding agents
  CLAUDE.md          "Read AGENTS.md"
```

### 4.1 Allowed imports

| Package | May import (workspace) | Must not import |
|---|---|---|
| `domain` | nothing | any workspace package, `node:*`, DOM, React, zod, any I/O library |
| `application` | `domain` | everything else, `node:*`, DOM, React, zod |
| `contracts` | nothing (third party: zod) | any workspace package |
| `adapters-node` | `domain`, `application`, `contracts` | `web-core`, `ui-kit`, any app, `plugin-sdk` |
| `job-runtime` | `domain`, `application`, `contracts`, `adapters-node` | web packages, apps |
| `plugin-sdk` | `contracts` | `domain`, `application`, `adapters-node`, `job-runtime`, web packages, apps |
| `web-core` | `contracts` | React, DOM globals (use ports), Node packages, `ui-kit`, apps |
| `ui-kit` | nothing internal (third party: React, Radix, Tailwind) | any workspace package |
| `apps/server` | `domain`, `application`, `contracts`, `adapters-node` | `job-runtime`, web packages |
| `apps/worker` | `domain`, `contracts`, `adapters-node`, `job-runtime` | web packages, `apps/*` |
| `apps/plugin-host` | `contracts`, `adapters-node` | `domain`, `application`, `job-runtime`, `plugin-sdk`, web packages |
| `apps/web` | `web-core`, `ui-kit`, `contracts` | Node packages, `domain`, `application`, `plugin-sdk` (plugin UI runs in sandboxed iframes and bundles the SDK itself, section 8.7) |
| `plugins/*` | `plugin-sdk` only | everything else |

Additional rules:

- No deep imports across packages. Each package exposes its public API through `src/index.ts` (and `plugin-sdk` through its `server` and `web` entry points).
- `contracts` knows nothing about the domain. Mapping between wire DTOs and domain types lives in the code that crosses the boundary: the HTTP transport in `apps/server`, the IPC client in `job-runtime`, and the adapters in `adapters-node`.
- The runtime interfaces that plugins program against (plugin context, task context, actions) are defined as types in `contracts`. `plugin-sdk` re-exports them with helpers such as `definePlugin`; `apps/plugin-host` and `job-runtime` implement them. This is why neither of them imports `plugin-sdk`.
- Inside `apps/web`, only files under `src/infrastructure/` may use `fetch`, `WebSocket`, `localStorage` or other browser I/O APIs.
- Enforce all of the above with dependency-cruiser and lint import restrictions (Biome `noRestrictedImports`). M0 must include a deliberately broken fixture proving that CI fails on a violation.

---

## 5. Domain model (`@fdash/domain`)

### 5.1 Roots and paths

- **Root**: a named top-level location configured by the administrator, typically a mounted volume. `{ id: RootId, label, capabilities, mount? }`, where capabilities are `writable`, `caseSensitive`, `supportsSymlinks`, `supportsPosixPermissions`.
- **Mounted root** (temporary mount): a file opened as a folder by a VFS provider contributed by a plugin, for example an archive. `mount: { source: VfsPath, providerId }` names the source file and the provider (`<pluginId>.<providerId>`). Its root id is derived from both, `<source>//<providerId>`, for example `media:/a/b.zip//acme-zip.zip`, so the same archive always gets the same root id and a tab showing it can recreate the mount after a restart. Mounts nest (an archive inside an archive: the source lies in another mounted root), up to 8 levels. A mounted root is read-only in v1, its label is the source file's name, and its capabilities come from the provider. The path bar builds its breadcrumb from the chain of sources (`media / a.zip / dir`).
- **VfsPath**: value object made of a `RootId` and an array of name segments, always relative to the root. Created only through `VfsPath.parse(rootId, text)` or `VfsPath.child(...)`, which reject empty segments, `.`, `..`, NUL characters and separators inside a segment.
- Wire format: `rootId:/a/b/c` (for example `media:/Movies/Alien (1979)`). The root itself is `media:/`. Inside a mounted root: `media:/a.zip//acme-zip.zip:/dir/file`; nested: `media:/a.zip//acme-zip.zip:/b.tar//acme-tar.tar:/x`. The format is unambiguous because `//` cannot occur inside a path (empty segments are invalid). Helpers for mounts (`mountRootId`, `mountSpecOf`, `mountChain`, `pathLineage`) live in the domain (ADR-0004).
- **Mount lifetime** (application, pure state model): a mount stays open while a client shows it in a tab, a job reads from it, or a mount nested in it is open; without holders it closes after a grace period. Mounts live in memory only (section 10.4).
- **The domain never sees OS paths.** Only VFS adapters translate a `VfsPath` into an OS path. This keeps the door open for Windows (desktop app) and remote providers.
- **EntryName** validation is generic. Platform-specific restrictions (Windows reserved names, trailing dots, case-insensitive collisions) are provider capabilities checked by the adapter, not hard-coded in the domain.

### 5.2 Entries

`Entry { path: VfsPath, name, kind: "file" | "directory" | "symlink" | "other", size?, mtime, mode?, isHidden, symlinkTarget? }`.
Hidden means "name starts with a dot" in v1.

### 5.3 Operations and plans

```ts
type Operation =
  | { type: "mkdir"; path: VfsPath }
  | { type: "copy"; from: VfsPath; to: VfsPath }        // file or directory (recursive)
  | { type: "move"; from: VfsPath; to: VfsPath }
  | { type: "rename"; path: VfsPath; newName: EntryName } // same directory
  | { type: "delete"; path: VfsPath }                     // recursive for directories, permanent in v1
  | { type: "writeFile"; path: VfsPath; content: Uint8Array } // small files only (default limit 1 MiB), e.g. .nfo from plugins
  | { type: "pluginOperation"; pluginId: string; operationId: string; input: JsonValue;
      inputs: VfsPath[]; declaredOutputs: VfsPath[] }    // plugin code in the job worker (pack, unpack), see below

type ConflictPolicy = "ask" | "overwrite" | "skip" | "rename" | "overwriteIfNewer";

interface Plan {
  id: PlanId;
  title: string;
  origin: { kind: "core" } | { kind: "plugin"; pluginId: string };
  operations: Operation[];
  conflictPolicy: ConflictPolicy;
  requiresConfirmation: boolean; // true for every plugin plan and every plan containing delete
}
```

Domain services:

- `PlanBuilder`: builds plans for core user actions (copy or move sources to a target directory, create folder, rename, delete).
- `PlanValidator`: pure checks that need no I/O: no operation copies or moves a directory into itself, no two operations write the same target, names are valid, `writeFile` content within limits, no target is read-only according to root capabilities passed in. Returns typed errors.
- Checks that need I/O (existence, free space) are done by use cases through ports, and again by the worker immediately before each step.
- Paths in mounted roots depend on their source file: an operation that removes the archive or one of its ancestors makes later reads from it invalid, and reading from an archive that an earlier operation of the same plan writes is rejected. Writes into a mounted root fail with `ROOT_READ_ONLY` (v1).

**Plugin operations.** `pluginOperation` extends the rule "plugins do not write" in one controlled way: the plugin may write only to its `declaredOutputs`. They are validated like every other target (roots exist and are writable, no two operations write the same path, no output inside one of the operation's own inputs), shown in the plan preview, and checked for conflicts with the plan's policy. An output is either a file or a directory, which is a write scope (the core creates it when missing; the plugin creates items below it; unpacking into the current folder or a root is allowed). The plugin never opens files itself: it reads its `inputs` (and items below them) through the SDK and writes each output through a stream the core gives it, into a partial file (`.fdash-partial-<jobId>-<seq>-<part>`) that the core renames atomically when the operation succeeds and deletes after a cancel or crash. The operation runs as a step of the job worker with progress, heartbeat and cancellation like any other step.

### 5.4 Jobs

```ts
type JobKind = "plan" | "pluginTask";

type JobStatus =
  | "draft"          // clipboard copy/cut: sources known, no target yet (section 11.5)
  | "queued"
  | "running"
  | "waitingInput"   // a question (e.g. a conflict) waits for the user
  | "cancelling"
  | "succeeded"
  | "failed"
  | "cancelled"
  | "interrupted";   // the server stopped while the job was running; can be resumed or discarded
```

Allowed transitions (the domain owns this state machine and rejects anything else):

| From | To |
|---|---|
| draft | queued (paste of a copy draft creates a new queued job and the draft stays; paste of a cut draft turns the draft itself into the queued job), cancelled (cleared or expired) |
| queued | running, cancelled |
| running | waitingInput, cancelling, succeeded, failed, interrupted |
| waitingInput | running, cancelling, interrupted |
| cancelling | cancelled, failed, interrupted |
| interrupted | queued (resume), cancelled (discard) |

A `Job` records `{ id, kind, status, ownerId, label, plan?, draft?, task?, progress, error?, createdAt, startedAt?, finishedAt?, attempt }`. A draft job has `kind: "plan"`, `draft: { mode: "copy" | "cut", sources }` and no plan; pasting builds the plan from the draft and the chosen target. `progress` is `{ phase: "scanning" | "working", bytesDone, bytesTotal?, itemsDone, itemsTotal?, currentItem? }`.

A **JobStep** is one concrete unit of work (one file copied, one directory created). Steps are recorded as they complete (in batches) so that an interrupted job can resume and the user can see what happened. Steps are not all pre-expanded up front, because a tree can contain millions of files.

### 5.5 Errors and results

- Expected failures are returned as `Result<T, DomainError>`. Use a tiny local `Result` implementation in `domain`, no library.
- `DomainError` is a discriminated union with a `code`: `NOT_FOUND`, `ALREADY_EXISTS`, `PERMISSION_DENIED`, `OUTSIDE_ROOT`, `NOT_A_DIRECTORY`, `ROOT_READ_ONLY`, `INVALID_NAME`, `CYCLE`, `NO_SPACE`, `IO_ERROR`, `CANCELLED`, `CONFLICT`, `INVALID_TRANSITION`, `PLUGIN_ERROR`, `VALIDATION_ERROR`, `UNSUPPORTED`, `WORKER_CRASHED`, `WORKER_UNRESPONSIVE`, `PROTOCOL_ERROR`, `PLAN_EXPIRED`.
- Exceptions are only for programmer errors. The transport maps error codes to HTTP status codes in one place.

---

## 6. Application layer (`@fdash/application`)

### 6.1 Ports

Ports are TypeScript interfaces in `application/src/ports/`. Signatures below are a starting point; keep them minimal and stable.

```ts
type ByteSource = AsyncIterable<Uint8Array>;

interface VfsProvider {
  readonly rootId: RootId;
  capabilities(): RootCapabilities;
  list(dir: VfsPath, signal?: AbortSignal): Promise<Result<Entry[], DomainError>>;
  stat(path: VfsPath): Promise<Result<Entry, DomainError>>;
  read(path: VfsPath, range?: { start: number; end?: number }): Promise<Result<ByteSource, DomainError>>;
  freeSpace(): Promise<Result<number | undefined, DomainError>>;
  // Mutation primitives. Used by the job runtime and by uploads only.
  mkdir(path: VfsPath): Promise<Result<void, DomainError>>;
  write(path: VfsPath, data: ByteSource, opts: { overwrite: boolean }): Promise<Result<void, DomainError>>;
  rename(from: VfsPath, to: VfsPath, opts: { overwrite: boolean }): Promise<Result<void, DomainError>>;
  remove(path: VfsPath, opts: { recursive: boolean }): Promise<Result<void, DomainError>>;
  sameDevice(a: VfsPath, b: VfsPath): Promise<boolean>;
}

interface RootRegistry { list(): Root[]; provider(id: RootId): Result<VfsProvider, DomainError>; } // configured roots only
interface PluginVfsProviderFactory { open({ rootId, spec: MountSpec, source: VfsProvider }): Promise<Result<VfsProvider, DomainError>>; } // provider code runs in the plugin host, reads the source through `source` (ranges); read-only VfsProvider
interface JobRepository { /* save, get, list, saveSteps, markInterrupted, prune */ }
interface JobScheduler { submit(job: Job): Promise<void>; cancel(id: JobId): Promise<void>; answer(id: JobId, a: Answer): Promise<void>; }
interface EventPublisher { publish(e: CoreEvent): void; }
interface FileWatcher { watch(dir: VfsPath): Unsubscribe; }
interface PluginRegistry { /* installed plugins, manifests, enabled state */ vfsProviders(); operations(); } // declarations of enabled plugins
interface PluginGateway { invokeCommand(...): Promise<Result<PluginAction, DomainError>>; computeColumn(...): Promise<...>; } // implemented by the application's plugin coordinator
interface PluginHostPool { onEvent(listener); activate(pluginId): Promise<Result<void, DomainError>>; call(request): Promise<Result<unknown, DomainError>>; release(pluginId): Promise<void>; stopAll(): Promise<void>; } // process mechanics only, thinks in plugins (ADR-0011)
interface PluginPackageManager { stageInstall(pkg); stageRemove(id); cancelPending(id); listPending(); applyPending(); } // results say "afterRestart" or "now" (8.4)
interface ApplicationLifecycle { restart(): Promise<void>; startId: string; } // Node: exit code 75; desktop shell: its own way
interface InstanceConfig { /* read-only values from fdash.yaml */ }
interface UserSettingsRepository { get(userId): UserSettings; update(userId, patch): Result<UserSettings, DomainError>; }
interface TabSetRepository { list(userId); save(userId, tabSet); delete(userId, id); }
interface PluginStateRepository { /* enabled, crash count, disabled reason, installed version */ }
interface PluginSettingsRepository { get(pluginId); update(pluginId, patch); }
interface PluginKvStore { get(pluginId, key); set(pluginId, key, value); delete(pluginId, key); }
interface PlanStore { put(plan, ownerId); get(id, ownerId); delete(id, ownerId); sweep(now); } // in memory, TTL and caps from InstanceConfig
interface IdentityProvider { identify(req: RequestMeta): Result<UserIdentity, DomainError>; } // v1: SingleUserIdentityProvider, always { id: "owner", displayName: "Owner" }
interface Clock { now(): Date; }
interface IdGenerator { next(): string; } // time-sortable ids (UUIDv7)
interface Logger { debug/info/warn/error(msg, fields?) }
interface WorkerPool { start(job, spec): WorkerHandle; } // spawns, messages and kills job workers and reports their events; no scheduling policy
interface ProcessLauncher { spawn(spec): ManagedProcess; } // used by the WorkerPool adapter; hides POSIX vs Windows process groups
interface Platform { openWithSystem?(p: VfsPath); revealInOs?(p: VfsPath); } // native integrations, unsupported on web
```

`RootResolver` (application service, not a port) is the only way use cases and the job coordinator reach a root: configured roots through `RootRegistry`, mounted roots opened on demand through `PluginVfsProviderFactory` (nested mounts open their parents first) and kept alive by the mount lifetime model (5.1). Because a mounted root id names its source and provider, any path resolves without prior registration.

### 6.2 Use cases

Each use case is a function or small class that receives its dependencies explicitly and returns a `Result`. No framework types appear in signatures.

- Read: `ListRoots`, `GetRoot`, `ListDirectory`, `StatEntry`, `ReadFileContent` (preview, download, range requests). All of them work in mounted roots too.
- Mounts: `ListMountProviders` (detection by extension and signature), `OpenMount`, `ReportClientMounts` (the set of mounted roots a client's tabs show), `SweepMounts` (closes idle mounts).
- Write: `UploadFile` (streams to a temporary name, then renames; not a job because it is bound to the HTTP request).
- Plans and jobs: `BuildTransferPlan` (copy or move), `BuildCreateFolderPlan`, `BuildRenamePlan`, `BuildDeletePlan`, `SubmitPlan`, `CreateClipboardDraft`, `AddToClipboardDraft`, `PasteClipboardDraft`, `CancelJob`, `AnswerJobQuestion`, `ResumeJob`, `DiscardJob`, `ListJobs`, `GetJob`.
- Watching: `WatchDirectories`, `UnwatchDirectories`.
- Plugins: `InstallPlugin`, `UninstallPlugin`, `EnablePlugin`, `DisablePlugin`, `InvokePluginCommand`, `StartPluginTask`, `ComputePluginColumn`.
- Plans: `GetPlan`, `DiscardPlan` (plans themselves are built by the plan use cases above).
- Settings and identity: `GetUserSettings`, `UpdateUserSettings`, `ListTabSets`, `SaveTabSet`, `DeleteTabSet`, `GetPluginSettings`, `UpdatePluginSettings`, `GetCurrentUser`.

---

## 7. Process topology and background jobs

```
Browser (UI) ── HTTP + WebSocket ──► [server process]
                                       ├─ Fastify transport (thin)
                                       ├─ use cases
                                       ├─ JobCoordinator  (application; implements JobScheduler)
                                       ├─ WorkerPool      (adapter; processes and IPC)
                                       ├─ PluginManager   (implements PluginGateway)
                                       └─ SQLite + JSON state files (single writer), PlanStore (memory)
                                            │ fork + IPC                │ fork + JSON-RPC
                                            ▼                           ▼
                                   [worker process] × N        [plugin host process] × M
                                   one per running job          one per active plugin
```

### 7.1 Rules

1. The server process only lists, stats, streams downloads and uploads, and runs small metadata operations needed by use cases. All copy, move, delete, mkdir, rename and writeFile operations run in workers.
2. Exactly one worker process per running job. The worker receives the job over IPC, executes it, reports and exits. Scheduling policy (queue, lanes, limits, state transitions, persistence, events) lives in `JobCoordinator` in `application`. The `WorkerPool` adapter in `adapters-node` launches the built worker entry (`apps/worker/dist/main.js`, path injected by the composition root) through `ProcessLauncher` and only spawns, messages and kills workers; the server never imports `job-runtime`. In this document "supervisor" means these two together (ADR-0007).
3. Workers never open the database. Everything they want to persist goes to the supervisor as IPC messages.
4. A worker aborts its current step and exits when the IPC channel disconnects (`process.on("disconnect")`), so no orphan keeps working after a server crash.
5. A plan that reads from a mounted root or contains a `pluginOperation` step makes the worker load that plugin's code. The worker then runs with read access to the plugin's directory and, for providers, to the outermost source file only (Node permission model, section 8.8); it reaches every other path through the core's VFS providers. Selection, progress, conflicts and cancellation work as for every other job.
6. Workers run in their own process group so the supervisor can kill the whole group. On POSIX: `detached: true` and `process.kill(-pid, signal)`. This lives behind `ProcessLauncher` so a Windows implementation can be added later.

### 7.2 Scheduling

- Global limit of concurrently running jobs (default 4) and a per-root limit (default 2), both configurable.
- A separate fast lane (default 2 slots) for small plans (single rename, mkdir, small delete) so they never wait behind a 50 GB copy.
- FIFO within each lane.

### 7.3 Worker IPC protocol (`contracts/ipc`)

Supervisor to worker: `start { job }`, `cancel { reason }`, `answer { questionId, answer, applyToAll }`.
Worker to supervisor: `ready`, `heartbeat { ts }`, `progress { ... }` (at most 4 per second), `stepStarted { stepRef, tempPath? }`, `stepsDone { steps[] }` (batched), `question { questionId, kind: "conflict", details }`, `log { level, message, fields }`, `result { status, summary, error? }`.
Both sides validate every message with zod. An invalid message is a protocol error: the supervisor kills the worker and fails the job.

### 7.4 Cancellation, hangs and crashes

- **Cancel**: status becomes `cancelling` and the supervisor sends `cancel`. The worker aborts its `AbortController`; copy loops check the signal at every chunk (for example every 1 MiB), delete the current temporary file and report `result: cancelled`.
- **Escalation**: if no result arrives within the grace period (default 5 s), the supervisor sends SIGTERM to the process group, then SIGKILL after another 3 s, and deletes the temporary file announced in the last `stepStarted`.
- **Heartbeat**: every 2 s. No heartbeat for 15 s means the worker is hung: kill it and fail the job with `WORKER_UNRESPONSIVE`.
- **Crash**: an exit without a `result` fails the job with `WORKER_CRASHED` and the exit code or signal. Other jobs and the server keep running.
- **Server restart**: on startup, jobs in `running`, `cancelling` or `waitingInput` become `interrupted`. The supervisor kills leftover worker processes if their PID still belongs to an fdash worker (verify through `/proc/<pid>/cmdline` on Linux; skip otherwise) and removes `.fdash-partial-*` files of those jobs. Resuming skips completed steps and redoes the incomplete one from scratch.

### 7.5 File operation semantics

- **Copy file**: write to `<targetDir>/.fdash-partial-<jobId>-<seq>`, then rename to the final name (atomic on the same filesystem). Preserve mtime; preserve mode where the provider supports it.
- **Copy directory**: walk depth first, create directories, copy files. Symlinks are copied as symlinks only if the provider supports them and the link target stays inside a root; otherwise they are skipped with a warning. Never follow a symlink that points outside a root.
- **Move**: same device means a single rename. Across devices it is copy, verify (size; optional checksum setting), then delete the source, file by file, so that a cancelled or crashed move never leaves a file missing from both places.
- **Delete**: recursive and permanent in v1, always with UI confirmation, executed as a job.
- **Copy out of a mounted root** (F5 in an archive): an ordinary copy job whose source provider is the plugin's provider, run inside the worker (7.1). Contents are streamed; no temporary extraction.
- **Plugin operation outputs**: each output file is written to its own partial file and renamed into place after the operation succeeds; conflicts use the plan's `ConflictPolicy`, decided by the core before a stream is handed to the plugin. A cancelled or crashed operation leaves no partial file and no half-written output.
- **Conflicts**: the plan's `ConflictPolicy` applies. With `ask`, the worker sends a `question`, the job becomes `waitingInput`, the UI asks the user, and the answer can apply to all remaining conflicts. `rename` produces `name (2).ext`, `name (3).ext`, and so on.
- **Scanning phase**: before working, the worker computes totals (bytes, items) in a cancellable scan phase so progress is meaningful. Progress is indeterminate until the scan finishes.
- **Free space**: for cross-device copies, check free space after scanning when the provider supports it and fail early with `NO_SPACE`.
- **Re-validation**: immediately before every step the worker re-checks that source and target resolve inside their roots (protects against symlinks swapped in during the job).

---

## 8. Plugin system

### 8.1 Execution contexts

| Context | Where it runs | Used for | Limits |
|---|---|---|---|
| Manifest | read by the server, no code | Static contributions: commands (with recommended keys), columns, settings schema, VFS providers, operations, viewer and side panel pages, activation events | Validated by zod |
| Plugin host | own process per plugin, started lazily | Short calls: command handlers that return an action, column values, settings validation; browsing mounted archives (VFS provider list, stat, read) | Per-call timeout (default 5 s); restart with backoff; reads a mount's source only through the core |
| Plugin task | job worker process (`pluginTask` job) | Long work: scanning, network lookups, analysis | Normal job controls (cancel, heartbeat, kill); read-only VFS; output is a plan and/or a report |
| Provider and operation code in a plan job | job worker process (`plan` job) | Copying out of a mounted archive; `pluginOperation` steps (pack, unpack) | Normal job controls; reads only the source file or the step's inputs; writes only declared outputs through core streams |
| Web page (optional) | sandboxed iframe in the browser | Custom viewers (F3) and side panels as plain HTML and JavaScript | `sandbox="allow-scripts"`; talks to fdash only through `postMessage` via the SDK (8.7) |

**Key rule:** plugins never mutate the filesystem directly. Mutations are always plans returned to the core, validated, previewed when `requiresConfirmation` is true (always true for plugin plans), and executed by the core job runtime. The only place plugin code produces file content is a `pluginOperation` step, and there it writes only to the plan's declared outputs through streams the core opens and finalises (5.3).

### 8.2 Package format

```
<plugin-id>/
  manifest.json
  server.js     (optional) ESM bundle; default export created with definePlugin()
  ui/           (optional) plain HTML pages with their JavaScript and CSS for viewers and side panels
  assets/       (optional)
  README.md
```

Distributed as a folder or as a `.fdash-plugin` zip archive uploaded in the UI. Plugins are built separately from fdash against a published `@fdash/plugin-sdk` version.

Example manifest:

```json
{
  "id": "movie-organizer",
  "name": "Movie Organizer",
  "version": "1.0.0",
  "sdk": "^1.0.0",
  "description": "Moves loose movie files into properly named folders using online metadata.",
  "entry": { "server": "server.js" },
  "activation": ["onCommand:movie-organizer.organize", "onColumn:movie-organizer.year"],
  "permissions": { "fs": "read", "network": ["api.themoviedb.org", "image.tmdb.org"] },
  "contributes": {
    "commands": [
      {
        "id": "movie-organizer.organize",
        "title": "Organize movies",
        "placements": ["contextMenu", "actionDialog", "palette"],
        "when": "selectionCount > 0 && rootWritable"
      }
    ],
    "columns": [{ "id": "movie-organizer.year", "title": "Year", "type": "number" }],
    "settings": {
      "type": "object",
      "properties": {
        "apiKey": { "type": "string", "secret": true },
        "folderTemplate": { "type": "string", "default": "{title} ({year})" }
      }
    }
  }
}
```

An archive plugin adds VFS providers, operations and commands with recommended keys (excerpt; the required fields are omitted):

```json
{
  "id": "acme-zip",
  "entry": { "server": "server.js" },
  "contributes": {
    "vfsProviders": [{ "id": "zip", "label": "Zip", "extensions": [".zip", ".cbz"], "signatures": [{ "offset": 0, "hex": "504b0304" }] }],
    "operations": [{ "id": "pack", "title": "Pack", "form": { "type": "object", "properties": { "level": { "type": "number" } } } }, { "id": "unpack", "title": "Unpack" }],
    "commands": [
      { "id": "acme-zip.pack", "title": "Pack into zip", "placements": ["contextMenu", "palette"], "keys": ["Alt+F5"] },
      { "id": "acme-zip.unpack", "title": "Unpack", "placements": ["contextMenu"], "keys": ["Alt+F9"], "when": "fileExtensions == '.zip'" }
    ],
    "viewers": [{ "id": "acme-zip.info", "title": "Archive info", "page": "ui/info.html", "extensions": [".zip"], "mobile": true }]
  }
}
```

The manifest schema lives in `contracts/plugin-manifest.ts`. Unknown top-level fields are rejected unless prefixed with `x-`.

### 8.3 Locations, built-in and installed plugins

- Built-in plugins: `<app>/plugins/<id>/`, part of the Docker image, built from `plugins/` in this repository. They cannot be uninstalled but can be disabled.
- Installed plugins: `/config/plugins/<id>/<version>/`.
- Plugin state: `/config/plugins/state.json`. Plugin settings: `/config/plugin-data/<id>/settings.json`. Plugin key-value data: the `plugin_kv` table in SQLite (section 10).
- Built-in plugins use exactly the same format and SDK as external ones. They prove that the SDK is sufficient.

### 8.4 Lifecycle

Installing, upgrading and removing a plugin take effect only after a controlled restart of the application. Nothing is installed, swapped or unregistered while the server runs. Enabling and disabling take effect immediately. Plugins are still added and removed without rebuilding the application and still run in their own processes.

- **Install (staging)**: upload, unpack to a temporary folder, validate the manifest, check the SDK range, reject ids that collide with built-in plugins, show requested permissions, ask the user to confirm, then move the package into a pending area (`/config/plugins/.pending/`). The plugin is listed with the pending change "install"; it becomes active at the next start. Emit `plugins.changed`.
- **Upgrade (staging)**: the same steps for a new version of an installed plugin; the old version keeps running until the restart. Pending change "upgrade to <version>".
- **Remove (staging)**: marks the plugin for removal; it keeps working until the restart. Pending change "remove". Plugin data is kept unless the user chooses to delete it.
- **Cancel a pending change**: discards the staged package or the removal mark.
- **Apply at startup**: before plugins are loaded, the server applies pending changes in order (remove, upgrade, install): move or delete files, update `/config/plugins/state.json`. A change that fails is reported in the plugin list with its error and does not stop the server.
- **Activate**: lazily, on the first matching activation event. The plugin coordinator starts a host process and calls `activate`.
- **Idle shutdown**: stop the host after 5 minutes without calls (configurable). Contributions stay registered because they come from the manifest.
- **Disable** (no restart): cancel running tasks of the plugin, stop the host, hide its contributions in the UI.
- **Enable** (no restart): show its contributions again; the host starts lazily.

**Restart.** A restart is a controlled exit of the server process with an exit code that means "restart" (75). In Docker the container restart policy (`restart: unless-stopped`) starts it again. Restart is behind the `ApplicationLifecycle` port, so a future desktop shell can restart in its own way. Two modes:

- **Restart now**: running jobs are cancelled in a controlled way and become `interrupted` (resumable after the restart), then the server exits.
- **After jobs finish**: the server stops starting new jobs (queued jobs wait and are shown as waiting for the restart), and exits when the running jobs have finished. A scheduled restart can be cancelled; queued jobs then start normally.

**Interfaces.** Plugin package management is behind the `PluginPackageManager` port. Its operations return whether a change takes effect after a restart or immediately, so live installation can be added later by replacing the adapter only, without changes in use cases, contracts or the UI (which shows pending changes only when there are any). The hosting strategy is behind the `PluginHostPool` port (process mechanics) used by the plugin coordinator in the application layer, which implements `PluginGateway` for use cases. The default is one process per plugin. A shared host (for example one process with one `worker_thread` per plugin) must be possible later by replacing the adapter only.

### 8.5 SDK surface (`@fdash/plugin-sdk`)

```ts
import { definePlugin } from "@fdash/plugin-sdk/server";

export default definePlugin({
  activate(ctx) {
    ctx.commands.register("movie-organizer.organize", async (args) => {
      // args: { selection: string[]; cwd: string; layout; pointer }
      return ctx.actions.startTask("scan", { paths: args.selection });
    });

    ctx.columns.register("movie-organizer.year", async (entries) =>
      entries.map((e) => ({ path: e.path, value: null })),
    );
  },

  tasks: {
    // Runs inside a job worker process.
    async scan(input, t) {
      // t.fs: read-only VFS (list, stat, read)
      // t.http: fetch limited to the manifest's network allowlist
      // t.kv: plugin key-value store
      // t.settings, t.progress(), t.signal, t.log
      return { plan: { title: "Organize 12 movies", operations: [] }, report: undefined };
    },
  },
});
```

Archive-like plugins also implement VFS providers and operations (types in `contracts`, re-exported by the SDK):

```ts
export default definePlugin({
  vfsProviders: {
    // Runs in the plugin host (browsing) and in job workers (copying out). `source` is read at any
    // offset through the core; the plugin never gets an OS path.
    zip: { async open(source, signal) { /* return { list, stat, read, close } over "/inner/paths" */ } },
  },
  operations: {
    // Runs as a pluginOperation step in a job worker.
    async pack(op) {
      // op.input (form values), op.inputs, op.outputs, op.fs (read-only, inputs only),
      // op.openOutput(path) → stream into a core partial file, op.mkdir, op.progress, op.signal
    },
  },
});
```

- Command handlers must be short and return an **action**: `showMessage`, `openForm` (JSON Schema form; the result is passed to a follow-up handler), `startTask`, `submitPlan` (always previewed), `openPath`, `none`.
- Task results are `{ plan?, report? }`. A report is a table (`columns`, `rows`) rendered by the core.
- The SDK exposes only types from `contracts`. Plugins never see core internals.

### 8.6 Declarative UI contributions

- **Commands** with placements: `contextMenu`, `toolbar`, `actionDialog` (shown when a selection is dropped onto a tab and under "More" on mobile), `palette`. A command may recommend default keys (`"keys": ["Alt+F5"]`). Keys belong to the keymap, not to the plugin: the recommendation is applied only when the chord is free, a conflict is shown in the keymap settings, and the user can remap or remove it. On mobile, plugin commands appear under "More".
- **VFS providers**: `{ id, label, extensions, signatures? }`. Opening a file (Enter) whose extension matches, confirmed by a signature when one is declared, mounts it as a read-only root (5.1). Several matching providers: the best match opens, and "Open as" lists the others.
- **Operations**: `{ id, title, form? }`, run as `pluginOperation` plan steps (5.3). The plugin's command opens the form and returns a plan (`submitPlan`) with the operation and its declared outputs; the core previews and executes it.
- **When clauses**: a tiny safe expression language over context keys (`selectionCount`, `selectionKinds`, `fileExtensions`, `rootWritable`, `layout`, `pointer`, `host`, and platform capability keys such as `canRevealInOs`). Implement a small parser and evaluator in `web-core`; never use `eval`.
- **Columns**: `{ id, title, type: "text" | "number" | "date" | "badge" }`. Values are computed by the plugin host in batches and cached by `(path, mtime, size)`.
- **Forms**: a JSON Schema subset (string, number, boolean, enum, array of strings) rendered by core components. Plugins may generate the JSON Schema from zod.
- **Plan preview**: a core component listing every operation as "before → after" with a checkbox per operation, so the user can deselect wrong items before execution.
- **Reports**: a core table component.
- **Viewer and side panel pages**: `{ id, title, page, extensions?, mimeTypes?, mobile }` (8.7).

### 8.7 Custom plugin UI in sandboxed iframes

A plugin that needs its own UI in a slot (`viewer` for F3, matched by MIME type or extension; `sidePanel`) ships a plain HTML page with its JavaScript in `ui/`. fdash shows it in an `<iframe sandbox="allow-scripts">` loaded from the same origin through the URL from `CoreClient.pluginAssetUrl` (14.1); the sandbox gives it an opaque origin, so it cannot read cookies, call the API or touch the app's DOM.

- **Messages only.** The page talks to fdash only through `postMessage`, wrapped by `@fdash/plugin-sdk/web` (bundled into the page): calls into the core (list, stat, read the file to show in chunks, invoke the plugin's own commands, open a path, show a message), the file to display, and events. Both sides validate every message against the protocol in `contracts` (`plugins/frame-protocol.ts`).
- **Theme.** fdash passes its theme as CSS custom properties (colours, fonts, sizes) at start and on every change; the SDK applies them to the page.
- **Keys and focus.** Shortcuts owned by the app (Escape, F3, tab switching and the others fdash lists at start) are forwarded by the SDK from the iframe to fdash. The iframe may receive focus and hands it back explicitly.
- **No framework required.** Plugins do not use React or anything else from fdash; replacing the fdash frontend framework does not break plugins. Each page declares in the manifest whether it supports touch layouts (`"mobile": true | false`).
- Pages and assets are served with a strict Content Security Policy and immutable cache headers.

### 8.8 Permissions and trust

- Permissions declared in the manifest are shown at install time and enforced by the API surface: tasks get a read-only VFS, `t.http` only reaches allowlisted hosts, and there is no write API at all (writes go through plans, and plugin operations write only declared outputs through core streams).
- VFS provider code reads only the mount's source file (through the core in the plugin host, directly with a single-file read permission in a job worker). Operation code reads only its inputs.
- Process isolation is **not** a security sandbox. Plugin code could call Node APIs directly. Mitigation: start plugin hosts and plugin task workers with the Node.js permission model (`--permission` with explicit `--allow-fs-read` and `--allow-fs-write` limited to the plugin directory and its data folder) if the chosen Node LTS supports it in a stable form. Record the decision in an ADR.
- The UI states the trust model clearly: install only plugins you trust.
- Settings marked `secret` are write-only from the browser's point of view: they are never sent back to the UI after saving.

### 8.9 Versioning

- `@fdash/plugin-sdk` follows semver. The core supports one SDK major version at a time.
- The manifest's `sdk` range is checked at install and at startup; incompatible plugins are disabled with a clear reason.
- CI runs all built-in plugins against the current SDK (contract tests).

### 8.10 Failure handling

- Host crash: restart with backoff (1 s, 5 s, 30 s). Three crashes within 10 minutes disable the plugin and notify the user.
- Call timeout: the call fails with `PLUGIN_ERROR`; the UI shows a message; the core keeps working.
- Task failure: an ordinary job failure.

### 8.11 Reference scenario: movie organizer (not built in v1)

This scenario defines what the SDK must make possible:

1. The user selects a folder and runs "Organize movies".
2. The command handler starts the task `scan`.
3. The task (in a worker) finds video files that are not in their own folder, parses title and year from file names, queries an online movie database (network permission), and builds target paths from the `folderTemplate` setting.
4. The task returns a plan (`mkdir`, `move`, `writeFile` for `.nfo`) and a report of uncertain matches.
5. The core shows the plan preview; the user deselects wrong matches and confirms.
6. The core executes the plan as a normal job.
7. A "Year" column shows cached results in the panel.

M5 must include a contract test where a fake plugin performs exactly this flow with fake HTTP and VFS.

### 8.12 Reference scenario: archive plugin (not built in v1)

A future plugin works with archives like Total Commander. It must need no core changes beyond sections 5.1, 5.3 and this section; the SDK contract tests for M5 include a fake archive plugin that goes through all four actions:

1. **Browse**: Enter on a supported file opens it as a mounted root; Backspace at the mount's root returns to the folder holding the archive; the path bar shows the source chain. Archives inside archives open the same way.
2. **Copy out**: F5 from an archive is an ordinary copy job with the plugin's provider as source, executed in the worker. F6 (move) out of an archive is not offered, because mounts are read-only in v1.
3. **Pack**: Alt+F5 (plugin command, recommended key) asks for options (form) and returns a plan with one `pluginOperation` whose declared output is the new archive.
4. **Unpack**: Alt+F9 returns a plan with a `pluginOperation` whose declared output is the target folder (a write scope).

Enter, Backspace and F5 are the core's open, parent and copy commands, which work in mounted roots without plugin commands. Alt+F5 and Alt+F9 belong to the plugin's commands; the defaults are recommendations in the manifest and remappable. On mobile all of them are under "More" or the normal tap and back gestures. The plugin is pure JavaScript or WebAssembly (14.1).

---

## 9. Transport: HTTP and WebSocket API

All routes are under `/api/v1`. Request and response bodies are zod schemas from `@fdash/contracts`; the server validates with `fastify-type-provider-zod`; the web client imports the same schemas (no code generation). Paths are passed as `rootId:/path` strings.

| Method and path | Purpose |
|---|---|
| `GET /me` | Current user (in v1 always the single built-in user) |
| `GET /roots` | Configured roots and capabilities |
| `GET /root?id=` | Any root, also a mounted one (opened on demand, for example for a tab restored after a restart) |
| `GET /mounts/providers?source=` | VFS providers that can open a file as a folder, best match first |
| `POST /mounts` | Open a file as a folder `{ source, providerId? }`; returns the mounted root |
| `GET /fs/list?path=&hidden=` | Directory listing |
| `GET /fs/stat?path=` | Single entry |
| `GET /fs/content?path=&disposition=inline\|attachment` | Preview or download, supports `Range` |
| `PUT /fs/upload?dir=&name=&conflict=` | Streamed upload |
| `POST /plans/transfer` | Build a copy or move plan `{ kind, sources[], targetDir, conflictPolicy }`; returns the stored plan with its id |
| `POST /plans/mkdir`, `POST /plans/rename`, `POST /plans/delete` | Build other core plans |
| `GET /plans/:id`, `DELETE /plans/:id` | Read a pending plan for preview; discard it when the preview is closed |
| `POST /jobs` | Submit a stored plan `{ planId, excludedOperations?: number[] }` and create a job |
| `POST /jobs/drafts` | Create a clipboard draft `{ kind: "copy" \| "cut", sources[] }` |
| `POST /jobs/drafts/:id/add` | Add sources to an existing draft |
| `POST /jobs/drafts/:id/paste` | Paste `{ targetDir, conflictPolicy }` |
| `GET /jobs?status=`, `GET /jobs/:id` | Job list and detail |
| `POST /jobs/:id/cancel`, `POST /jobs/:id/answer`, `POST /jobs/:id/resume` | Job control |
| `DELETE /jobs/:id` | Discard a finished, interrupted or draft job |
| `GET /plugins`, `POST /plugins` (multipart), `POST /plugins/:id/enable`, `POST /plugins/:id/disable`, `DELETE /plugins/:id` | Plugin management. `GET /plugins` returns each plugin with its pending change (`install`, `upgrade` with the target version, `remove`) and whether a restart is required. `POST /plugins` and `DELETE /plugins/:id` stage a change and report when it takes effect (`afterRestart`) |
| `DELETE /plugins/:id/pending` | Cancel a plugin's pending change |
| `GET /system/restart` | Restart state: whether changes are pending, whether a restart is scheduled (mode `afterJobs`) or in progress, and how many jobs are still running |
| `POST /system/restart` | Restart `{ mode: "now" \| "afterJobs" }` |
| `DELETE /system/restart` | Cancel a scheduled restart |
| `POST /plugins/:id/commands/:commandId` | Invoke a command `{ context }`, returns an action |
| `POST /plugins/:id/columns/:columnId` | Compute column values for a batch of paths |
| `GET /plugins/:id/:version/assets/<file>` | Plugin pages and assets for sandboxed iframes; strict CSP, immutable cache headers |
| `GET /me/settings`, `PATCH /me/settings` | Personal settings of the current user |
| `GET /me/tab-sets`, `PUT /me/tab-sets/:id`, `DELETE /me/tab-sets/:id` | Saved tab sets of the current user |
| `GET /plugins/:id/settings`, `PATCH /plugins/:id/settings` | Plugin settings (`secret` values are write-only) |
| `GET /health` | Health check (no auth) |

While a restart is scheduled, `queued` jobs are returned with `holdReason: "restart"` (the domain status stays `queued`), and submitting a job is accepted but the job waits.

Plans are always built and stored on the server (core plans by the `/plans/*` endpoints, plugin plans by plugin tasks) and submitted by id. The client can only exclude operations, never edit or inject them, and the server validates the plan again at submission. Plans live only in memory with expiry and caps from `fdash.yaml` (section 10.4); an unknown or expired plan id returns `PLAN_EXPIRED`.

Errors use one shape: `{ "error": { "code": "NOT_FOUND", "message": "...", "details": {} } }` with codes from `DomainError`.

**WebSocket `/api/v1/events`**

- Client to server: `watch { paths[] }`, `unwatch { paths[] }`, `mounts.inUse { rootIds[] }` (the full set of mounted roots the client's tabs show, sent when it changes; a disconnect releases them). Only directories visible in open tabs are watched.
- Server to client: `job.updated { job }`, `job.progress { id, progress }` (throttled), `job.question { id, question }`, `fs.changed { path }` (debounced 250 ms per directory), `plugins.changed`, `settings.changed`, `system.restart { state }` (restart scheduled, cancelled or starting; the client shows the restart overlay when it starts), `mounts.closed { rootIds, reason }` (mounts closed while possibly in use because their plugin became unavailable, their source changed or the provider failed; tabs move to the folder of the outermost source).
- The client reconnects with backoff and invalidates cached queries after reconnecting. After a restart it reconnects the same way and reloads the page when the server reports a different start id.

---

## 10. Persistence

State lives in four places, chosen by how the data behaves. Every store is behind an application port, so any of them can be replaced later without touching use cases.

### 10.1 Instance configuration: `/config/fdash.yaml` (read-only for the app)

Settings that apply to the whole instance and belong to the administrator: roots, job concurrency and limits, retention, plan store limits, upload limits. Edited by hand; the app only reads it at startup (section 13). It is never edited from the UI, and nothing in it is duplicated in UI-editable settings.

### 10.2 JSON files in `/config` (small, rarely written)

| Data | File | Owner |
|---|---|---|
| Personal settings: date and size formats, theme, custom keymap, default conflict policy, new-tab start location, default view and sort, show hidden files, home folder | `/config/users/<userId>/settings.json` | user |
| Saved tab sets | `/config/users/<userId>/tab-sets.json` | user |
| Plugin state: enabled, crash count, disabled reason, installed version | `/config/plugins/state.json` | global |
| Installed plugin packages | `/config/plugins/<id>/<version>/` | global |
| Plugin settings (including `secret` values) | `/config/plugin-data/<id>/settings.json` | global |

Rules for JSON files:
- Only the server process writes them, always atomically (write to a temporary file in the same directory, `fsync`, rename).
- Every read is validated with a zod schema that carries a `schemaVersion`; migrations of the file format run at startup.
- An invalid file stops startup with a clear message naming the file and the problem. The app never silently overwrites a file it could not parse.
- The files may be edited by hand only while fdash is stopped. The app does not watch them.
- In v1 the only `userId` is `owner`.

### 10.3 SQLite: `/config/fdash.db` (built-in `node:sqlite`)

For data that needs transactions, crash safety or volume.

| Table | Content |
|---|---|
| `jobs` | id, kind, status, owner_id, label, plan_json, draft_json, task_json, progress_json, error_json, attempt, created_at, started_at, finished_at, expires_at (drafts) |
| `job_steps` | job_id, seq, operation_index, source, target, status, bytes, error_code; index on (job_id, status) |
| `job_logs` | job_id, ts, level, message (capped per job) |
| `plugin_kv` | plugin_id, key, value_json, updated_at; primary key (plugin_id, key) |
| `schema_meta` | schema version for migrations |

- Use Node's built-in `node:sqlite` module (no native addon to compile, which also matters for the future Electron build). Verify in ADR-0001 that the chosen Node LTS ships it in a usable state and that Electron exposes it; fall back to `better-sqlite3` only if not.
- WAL mode, `busy_timeout` set, foreign keys on. Only the server process opens the database.
- Typed access through a thin repository layer in `adapters-node`. Use Drizzle ORM only if it supports `node:sqlite` in the chosen version; otherwise hand-written SQL with zod-validated row mapping. Migrations are numbered SQL files applied at startup.
- Finished jobs are pruned after `jobs.retentionDays`; drafts expire after `jobs.draftExpiryHours` (both in `fdash.yaml`).
- `/config` must be on a local disk; SQLite locking is unreliable on NFS or SMB.

### 10.4 Memory only (lost on restart by design)

**Plans** are kept only in memory in a `PlanStore` (port in `application`, in-memory adapter):
- A plan lives from the moment it is built until it is submitted as a job (then it is copied into the job record), discarded by the client, or expired.
- Expiry: `plans.ttlMinutes` after the last access (default 30).
- Caps: at most `plans.maxPerUser` pending plans per user (default 50) and `plans.maxTotalMegabytes` in total (default 50); when a cap is exceeded the least recently used plans are evicted.
- A periodic sweep removes expired plans. Closing a preview dialog without confirming deletes the plan immediately (`DELETE /plans/:id`).
- A plugin task that produced a plan stores the `planId` in its job result. If the plan has expired or the server restarted, the job shows "plan expired, run again" and submission fails with `PLAN_EXPIRED`.
- Pending plans hold no locks and block nothing. Every plan is validated again against the current disk state at submission.

**Mounts** (archives opened as folders) are memory only. Their root ids are derived from source and provider, so tabs and interrupted jobs recreate them after a restart; an archive that is gone or a plugin that is disabled leaves the tab at the source's folder with a message.

Also memory only: computed plugin column values (bounded cache keyed by path, mtime and size) and directory listings (never cached on the server).

### 10.5 Browser (per device)

The current workspace (open panels, tabs, selection), layout and input overrides are stored per device in browser storage, wrapped in `try/catch` and behind the `Storage` port. Named tab sets live on the server (10.2) so they are shared across devices.

---

## 11. Frontend

### 11.1 Layering

```
packages/web-core/src/          (no React, no DOM globals)
  workspace/   Pure model and reducers: panels, tabs, history, selection, cursor, sort, view mode
  commands/    Command registry, when-clause parser and evaluator, built-in command definitions
  keymap/      Keymap model, default keymaps, conflict detection
  targets/     TargetResolver
  layout/      Layout and input policy (breakpoints, hysteresis, overrides)
  gestures/    Gesture thresholds and pure gesture classification logic
  ports/       CoreClient, Storage, Platform, Clock interfaces

apps/web/src/
  infrastructure/  HttpWsCoreClient (implements CoreClient), browser Storage, web Platform
  features/        Feature modules wiring web-core, TanStack Query and ui-kit: panel, tabs, jobs, clipboard, plugins, settings, viewer
  ui/              App shell, pages, layout components
  main.tsx         Composition root of the web app
```

Rules:

- React components never call `CoreClient`, `fetch` or storage directly. They use feature hooks, which use TanStack Query and `CoreClient`, and they trigger behaviour by dispatching command ids.
- What a command does, how the target is resolved and which layout applies are decided in `web-core` and unit tested without React or a DOM.

### 11.2 Workspace model

```ts
interface Workspace { panels: [Panel, Panel]; activePanel: 0 | 1; }
interface Panel { id: string; tabs: Tab[]; activeTabId: string; }
interface Tab {
  id: string;
  path: string;                   // "rootId:/a/b", also inside a mount: "media:/a.zip//acme-zip.zip:/dir"
  history: { back: string[]; forward: string[] };
  selection: string[];            // entry names
  cursor?: string;
  sort: { key: "name" | "ext" | "size" | "mtime"; dir: "asc" | "desc" };
  viewMode: "details" | "compact";
  showHidden: boolean;
  locked: boolean;
}
```

A tab inside a mounted root reports it through `mounts.inUse`, so the mount stays open while the tab shows it. "Parent directory" at the root of a mount goes to the folder holding the archive (cursor on the archive). The path bar shows the chain of sources as breadcrumbs.

The model always has two panels. In the single layout, one tab strip shows the tabs of both panels (the first panel's tabs, a visual separator, then the second panel's tabs). The active panel is whichever owns the active tab. New tabs go to the active panel. Switching back to the dual layout restores the two panels unchanged.

### 11.3 Layout and input policy

Two independent decisions:

- **Layout**: `override ?? (availableWidth >= 900 ? "dual" : "single")` with hysteresis (switch to single below 860 px, back to dual above 940 px). Constants live in `web-core/layout`.
- **Input**: `override ?? (matchMedia("(pointer: coarse)").matches ? "coarse" : "fine")`. Individual interactions also check `PointerEvent.pointerType`, so touch gestures and mouse interactions both work on hybrid devices.

Keyboard shortcuts are active in every layout. Users can override layout (auto, single, dual) and input (auto, touch, mouse) in settings, stored per device.

### 11.4 Commands and keymap

`Command { id, titleKey, icon?, when, run(ctx) }`. The keymap maps key chords to command ids. Shortcuts are ignored while focus is in a text input, except Escape. Chords are matched on `KeyboardEvent.code` (physical key), not on `key`, so they work with any keyboard layout and with macOS Option combinations.

Browsers reserve some shortcuts in a normal tab (for example Ctrl/Cmd+T, Ctrl/Cmd+W, Ctrl/Cmd+N, Ctrl/Cmd+Tab), so the defaults avoid them. Function keys have browser defaults too (F5 reload, F3 find, F7 caret browsing); the app calls `preventDefault` and the end-to-end suite verifies this in Chromium. A clickable function-key bar at the bottom of the desktop layout works as a fallback and for discoverability.

Default desktop keymap (all remappable, conflicts detected):

| Keys | Command |
|---|---|
| Tab | Switch active panel |
| Enter | Open entry (a file a VFS provider can open is mounted as a folder) |
| Backspace | Parent directory (at a mount's root: the folder holding the archive) |
| Insert, Space | Toggle selection and move cursor down |
| Shift+Up / Shift+Down | Extend selection |
| Ctrl+A | Select all |
| Numpad + / Numpad − | Select or deselect by pattern |
| Typing letters | Quick search: jump to the next matching name |
| F2, Shift+F6 | Rename |
| F3 | View (viewer plugins) |
| F5 | Copy to target |
| F6 | Move to target |
| F7 | New folder |
| F8, Delete | Delete (with confirmation) |
| Ctrl+C / Ctrl+X / Ctrl+V | Clipboard draft: copy, cut, paste |
| Alt+T / Alt+W | New tab / close tab |
| Alt+, / Alt+. | Previous / next tab |
| Alt+1 … Alt+9 | Go to tab N |
| Alt+F1 / Alt+F2 | Choose root for left / right panel |
| Alt+R | Refresh |
| Alt+H | Toggle hidden files |
| Ctrl+U | Swap panels |

Plugin commands may recommend default keys in their manifest (for example Alt+F5 pack, Alt+F9 unpack for an archive plugin). They are added only when the chord is free; conflicts are listed in the keymap settings and the user can remap them like any other command.

### 11.5 Target resolution, clipboard and drag to tab

- `TargetResolver` in `web-core`: in the dual layout the target of F5 and F6 is the active tab of the other panel; in the single layout the result is "ask", which opens a folder picker listing open tabs first, then roots and saved tab sets. Never guess a target silently.
- F5 and F6 open a confirmation dialog with the target (editable) and the conflict policy, then build and submit the plan.
- **Clipboard (MiXplorer-style)**: Copy or Cut creates a server-side draft job, so it survives reloads and is visible on other devices. A clipboard bar shows pending drafts with Paste and Clear. Copy drafts can be pasted repeatedly into different folders; a cut draft is consumed by its first paste. When a draft already exists and the user copies again, offer "New clipboard" or "Add to existing".
- **Copy to / Move to**: commands that open the folder picker directly.
- **Drag to tab**: dragging a selection onto a tab header (or onto the other panel in the dual layout) opens an action dialog: Copy here, Move here, plus plugin commands with the `actionDialog` placement.

### 11.6 Desktop interaction

- Two panels, each with a tab strip, an editable path bar with breadcrumbs, a details list (name, extension, size, modified, plugin columns) and a status line (selection count and size, free space).
- Function-key bar at the bottom; jobs indicator with a badge, opening a jobs drawer with progress, cancel and pending questions.
- Mouse: click selects, Ctrl+click toggles, Shift+click selects a range, double-click opens, right-click opens the context menu, drag and drop works between panels and onto tab headers.

### 11.7 Mobile interaction (MiXplorer-inspired)

These behaviours are acceptance criteria for M4. All thresholds are constants in `web-core/gestures` and covered by Playwright touch tests.

1. **Tabs are horizontally paged views** across the full width of the list area, implemented with CSS scroll-snap (`scroll-snap-type: x mandatory`). Only the active tab and its direct neighbours are rendered.
2. **Swiping past the last tab creates a new tab**: a phantom "+ New tab" page follows the last tab; when it snaps into view, a new tab is created there (starting location per setting: home root or a copy of the current folder). Swiping before the first tab reveals a phantom "Bookmarks" page (roots, bookmarks, saved tab sets).
3. **Direction lock**: after about 10 px of movement the gesture is classified; if it is more vertical than horizontal (angle above 30° from horizontal), only vertical scrolling happens until the finger is lifted.
4. **Edge exclusion**: gestures that start within 20 px of the left or right screen edge are left to the operating system (system back gesture).
5. **Selection**: long-press (about 450 ms) enters selection mode and selects the item; in selection mode a tap toggles; long-press on another item selects the whole range in between.
6. While in selection mode, horizontal tab swiping is disabled except during a selection drag (item 8).
7. **Bottom action bar** in selection mode: Copy, Cut, Delete, Rename (single item), More (all other commands, including Copy to, Move to and plugin commands). Outside selection mode: New folder, Paste (when a draft exists), Sort and view, More.
8. **Drag selection to a tab**: long-press an already selected item and drag; the tab strip becomes a list of drop targets; dropping onto a tab opens the action dialog from 11.5. Implemented with dnd-kit pointer and touch sensors.
9. **Long-press on a tab header** opens the tab menu (close, close others, duplicate, lock, set as home, save tab set). Long-press on the path bar offers edit path and copy path.
10. **Pull down** at the top of the list refreshes it.
11. Touch targets are at least 44 px; list rows use the compact view (icon, name, size and date on a second line); the list never scrolls horizontally.
12. Haptic feedback through `navigator.vibrate` where supported, on entering selection mode and on drop.

### 11.8 Performance

- Virtualized lists everywhere.
- Target: a 10,000-entry directory lists in under 500 ms on a local disk (server side) and scrolls smoothly on a mid-range phone.
- Sorting and filtering of very large listings may move to a Web Worker if profiling shows a need.

### 11.9 PWA

- Web app manifest and service worker caching the app shell, so fdash can be installed on a phone's home screen.
- Core features must work without the service worker (desktop readiness).
- `share_target` in the manifest so files shared from other Android apps can be uploaded into a chosen folder.

### 11.10 Accessibility and i18n

- The file list uses grid or listbox ARIA semantics with a roving tabindex and a visible focus indicator.
- All UI strings go through i18next; English is the only locale in v1. Dates and sizes are formatted with `Intl`.

### 11.11 Plugin changes and restart

- No global bar across the application.
- In plugin settings, above the plugin list, a notice "Changes take effect after a restart" with the buttons "Restart now" and "After jobs finish", shown while changes are pending.
- Each affected plugin has a label: "Installs after restart", "Removed after restart", "Updates to <version> after restart".
- While changes are pending or a restart is scheduled, the Settings menu item shows a small dot.
- In "After jobs finish" mode, waiting jobs in the jobs panel show "Waiting for application restart", and the panel offers "Cancel scheduled restart".
- During a restart a short full-screen overlay "Restarting…" is shown; the client reconnects and reloads by itself.

---

## 12. Security

- **No authentication in v1.** fdash has no login, no passwords, no accounts and no sessions. It is meant to run behind a reverse proxy that protects it, typically with **Authelia** forward authentication. fdash does not read any identity headers in v1.
- **Identity is still a first-class concept** so that several users can be added later without restructuring:
  - Every request is resolved to a `UserIdentity` through the `IdentityProvider` port. v1 ships only `SingleUserIdentityProvider`, which always returns the built-in user `owner`.
  - Every user-owned record carries an `ownerId`: jobs (including drafts), tab sets and per-user preferences. Use cases receive the identity explicitly and filter by it, even though in v1 there is only one value.
  - Global data (roots, plugins, plugin settings, plugin key-value data) has no owner.
  - A later `ProxyHeaderIdentityProvider` (Authelia's `Remote-User` header, accepted only from trusted proxy addresses) and per-user permissions are backlog items.
- **Deployment guidance (README)**: fdash must not be reachable without the protecting proxy. Do not publish its port to the host or the internet; attach it only to the internal Docker network used by the reverse proxy.
- **Bind address**: `server.host` defaults to `127.0.0.1`; the Docker image sets `FDASH_HOST=0.0.0.0`. When bound to a non-loopback address, the server logs a prominent warning that fdash has no authentication and must only be reachable through the protecting proxy.
- **CSRF**: the browser sends the proxy's session cookie automatically, so mutating requests must carry a custom header (`X-Fdash: 1`) and pass an `Origin` check (against `FDASH_PUBLIC_URL` if set, otherwise against the request's `Host`); WebSocket upgrades check `Origin` the same way.
- **Path safety**: only configured roots are reachable; every path goes through `VfsPath`; the local VFS adapter resolves the real path and verifies that it stays inside the root on every call; the worker re-checks before each step.
- **Read-only roots** are enforced in the domain (plan validation) and in the adapter.
- **Uploads**: configurable size limit; written to a temporary name and renamed on completion.
- **Serving user files**: HTML, SVG and other active content is served as an attachment or with a sandboxing Content-Security-Policy, never as active content in the app origin.
- **App CSP**: `default-src 'self'`; plugin web bundles are served from the same origin under `/api/v1/plugins/`.
- **Processes**: the container runs as a non-root user (PUID and PGID).
- **Secrets**: plugin settings marked `secret` are stored in `/config/plugin-data/<id>/settings.json` (plaintext in v1, documented; the file is created with mode 0600) and never returned to the browser.
- **Dependencies**: `pnpm audit` runs in CI.

---

## 13. Configuration and deployment

- Instance configuration comes from `/config/fdash.yaml`, validated with zod at startup. A small set of environment variables can override individual keys (convenient in docker-compose). Invalid configuration stops the server with a clear message. Every tunable value in this brief that says "configurable" is a key in this file.

Example with all keys and their defaults:

```yaml
server:
  host: 127.0.0.1           # the Docker image sets 0.0.0.0
  port: 8080
  publicUrl: null            # used for the Origin check; falls back to the Host header
  logLevel: info
roots:                        # required, at least one
  - id: media
    path: /data/media
    writable: true
  - id: backup
    path: /data/backup
    writable: false
jobs:
  maxConcurrent: 4
  maxConcurrentPerRoot: 2
  fastLaneSlots: 2
  retentionDays: 30
  draftExpiryHours: 24
  cancelGraceSeconds: 5
  heartbeatTimeoutSeconds: 15
  verifyCrossDeviceMoveWithChecksum: false
plans:
  ttlMinutes: 30
  maxPerUser: 50
  maxTotalMegabytes: 50
uploads:
  maxFileMegabytes: 4096
plugins:
  idleShutdownMinutes: 5
  callTimeoutSeconds: 5
```

| Environment variable | Overrides |
|---|---|
| `FDASH_HOST` | `server.host` |
| `FDASH_PORT` | `server.port` |
| `FDASH_PUBLIC_URL` | `server.publicUrl` |
| `FDASH_LOG_LEVEL` | `server.logLevel` |
| `FDASH_ROOTS` | `roots` (compact form `media=/data/media:rw,backup=/data/backup:ro`) |
| `PUID` / `PGID` | User and group the server runs as (container entrypoint, default `1000`) |

- **Docker image**: multi-stage build (install, build, runtime) on `node:<LTS>-slim`; an entrypoint drops privileges to PUID/PGID (for example with `setpriv`); one exposed port; `HEALTHCHECK` on `/api/v1/health`; volumes `/config` and `/data`.
- Provide an example `docker-compose.yml` in the README with `restart: unless-stopped`. The README explains that installing, upgrading or removing a plugin restarts the server process (exit code 75) and relies on this restart policy; without a restart policy the server stays stopped after such a restart.
- Logs: JSON to stdout. Worker and plugin logs are forwarded over IPC and tagged with `jobId` or `pluginId`.

---

## 14. Desktop-app readiness (design constraint, not a v1 deliverable)

The web application is the priority. A desktop application is a future vision. It will be built with **Electron**, because Electron contains a real Node.js runtime, so the core (workers, plugin hosts, SQLite, `child_process` IPC) runs there unchanged (`node:sqlite` availability in Electron's Node build must be confirmed when desktop work starts). Record this as ADR-0006 in M0, including the rejected alternatives (Tauri: Node core would run as a separate sidecar; Deno Desktop: experimental, Node compatibility of `fork` IPC and native modules unproven; React Native desktop and Avalonia: second UI or different language).

The desktop application will reuse `domain`, `application`, `contracts`, `adapters-node`, `job-runtime`, the plugin system, `web-core`, `ui-kit` and most of `apps/web`.

Constraints that must hold from M0:

1. The web UI talks to the core only through the `CoreClient` port. A future `IpcCoreClient` replaces `HttpWsCoreClient`.
2. `apps/server` separates **core bootstrap** (create adapters, use cases, supervisor, plugin manager) from **HTTP transport** (Fastify routes and WebSocket). The desktop app reuses the core bootstrap with a different transport, or runs Fastify bound to localhost.
3. No Docker or Linux assumptions outside adapters and the Docker files: OS paths only in VFS adapters, process control only through `ProcessLauncher`, ownership and permissions only as optional capabilities.
4. The local VFS adapter is written portably: `node:path` functions, no string concatenation of paths, case sensitivity as a capability. Windows tests come later, but the code must not prevent them.
5. Identity goes through `IdentityProvider` (the desktop app uses a single local user).
6. Native integrations (open with the default application, reveal in the OS file manager, drag files out to the OS, system trash) go through the `Platform` port. The web implementation reports them as unsupported and the UI hides them with `when` clauses.
7. The service worker is optional.
8. Memory stays proportional to activity: worker processes exist only while jobs run, plugin hosts start lazily and stop when idle, and the plugin hosting strategy can be swapped (section 8.4) so a desktop build can use one shared host to save memory.
9. Startup stays light: the core bootstrap does no scanning, no plugin activation and no network calls; migrations run only when the schema version changed; directory watchers exist only for open tabs. The UI renders the last known workspace immediately and refreshes listings when the core is ready. Measure startup in CI from M6 onwards (time to first listing) so regressions are visible.

### 14.1 Plugins must be deployment-agnostic

The same plugin package must work, without changes or rebuilds, on the Docker server with the web UI and in the future Electron application. Rules:

1. **Only the SDK, never the environment.** Plugins get paths, storage, settings, network access and platform information exclusively through the SDK. They never read environment variables, absolute OS paths, `process.cwd()` or deployment-specific URLs.
2. **Only VfsPath.** Plugins see and return `rootId:/path` strings, never OS paths. This works the same for Docker volumes and for local folders on a desktop machine (including Windows later).
3. **No direct I/O built-ins.** Plugin server code must not import `node:fs`, `node:child_process`, `node:net`, `node:http(s)`, `node:worker_threads` or similar. Pure computation built-ins (`node:crypto`, `node:path` for string handling of names, `node:util`) are allowed. The plugin template enforces this with a lint rule, and the Node.js permission model backs it up at runtime (section 8.8).
4. **Pure JavaScript or WebAssembly only.** No native Node addons in plugins: their binary interface differs between Node.js and Electron and between operating systems. A plugin that needs heavy computation uses WebAssembly (for example compression in an archive plugin).
5. **Process launching is the core's job.** Plugin hosts and plugin task workers are started through `ProcessLauncher`. On the server this is `child_process.fork`; in Electron the desktop ADR will choose between Electron's utility processes and `child_process.fork` with Electron's Node mode. Plugins cannot tell the difference.
6. **Plugin web assets are resolved, never hard-coded.** The web app obtains the URL of a plugin page from `CoreClient.pluginAssetUrl(pluginId, version, file)` and loads it into a sandboxed iframe. On the server this returns `/api/v1/plugins/<id>/<version>/assets/<file>`; in Electron it will return a custom protocol URL. Plugin pages never construct URLs to the core; they talk to fdash only through `postMessage`, wrapped by `@fdash/plugin-sdk/web` (8.7), so they do not depend on the web app's framework.
7. **Capabilities instead of assumptions.** The SDK exposes `ctx.platform`: `{ host: "server" | "desktop", capabilities: { openWithSystem, revealInOs, ... } }`, and the same values are available in `when` clauses (`host`, `canRevealInOs`, ...). A plugin that wants a desktop-only feature declares it with a `when` clause, so it is hidden on the web instead of failing.
8. **Same permissions everywhere.** Network allowlists, read-only VFS for tasks and plan-only mutations apply identically in both deployments.
9. **Tested host-agnostic.** The SDK contract test suite runs every built-in plugin against a fake host in both `host: "server"` and `host: "desktop"` configurations from M5 onwards.

Work expected later, not now: the Electron shell itself, an `IpcCoreClient`, Windows path and permission semantics, packaging, code signing, auto-update, native menus.

---

## 15. Quality, testing and conventions (hard constraints)

### 15.1 Commands

- `pnpm check`: TypeScript build (`tsc -b`), Biome (format check and lint), ESLint (type-aware rules), dependency-cruiser, Knip, Vitest. Must pass before every commit. Keep it fast (target under 2 minutes on a laptop).
- `pnpm test:e2e`: Playwright in Chromium (desktop and Android emulation).
- `pnpm dev`: server, worker build watch and web dev server together.

### 15.2 Test strategy

| Layer | What and how |
|---|---|
| domain | Pure unit tests; property-based tests (fast-check) for `VfsPath` parsing including nested mounted paths, and the job state machine; plan validation of mounted sources and plugin operation outputs |
| application | Every use case with in-memory adapters (`InMemoryVfs`, `InMemoryJobRepository`, `FakeClock`, `FakeScheduler`); the mount lifetime model with property tests; `RootResolver` with a fake archive provider (nested mounts, idle closing, forced closing) |
| adapters-node | Integration tests against real temporary directories and a real SQLite file; JSON stores: atomic write survives a simulated crash between write and rename, invalid file stops startup with a clear error, schema version migration; PlanStore: expiry after TTL, eviction by count and by size, owner isolation |
| restart | "Restart now": running jobs end `interrupted` and resume after the restart; "After jobs finish": no new job starts while the restart is scheduled, the server exits with code 75 when running jobs finish; cancelling a scheduled restart lets queued jobs start; `ApplicationLifecycle` is called exactly once |
| jobs | Integration tests spawning real workers: success; crash mid-job (exit code 1); hang that ignores cancel (must be killed within grace period plus 3 s); cancel during a large copy (no partial file left); server restart (job becomes interrupted, then resumes); conflict question and answer; cross-device move semantics where testable |
| contracts | Schema round trips; invalid IPC message leads to worker kill and job failure |
| plugins | Staging a package (unpack, manifest and SDK range validation, permission confirmation) into the pending area without activating it; applying pending install, upgrade and removal at startup, including a failing change that does not stop the server; enable and disable without restart; SDK contract test for the movie-organizer flow with fakes; SDK contract test with a fake archive plugin that goes through browse, copy out, pack and unpack (8.12); a plugin operation cannot write outside its declared outputs and leaves no partial file after cancel or crash; the iframe protocol (messages validated both ways, app keys forwarded, focus hand-over); all built-in plugins against the current SDK in both `host: "server"` and `host: "desktop"` configurations; host crash and auto-disable; template lint rule rejects forbidden built-ins |
| security | Path traversal (`..`, encoded variants, symlink escape), writes to read-only roots, upload size limit; CSRF header and `Origin` checks; user-owned records always carry `ownerId` and use cases filter by identity (tested with a fake provider returning two different users) |
| web-core | Reducers, target resolution, when clauses, keymap conflicts, layout hysteresis, gesture classification |
| end-to-end | Desktop (Chromium): keyboard navigation, selection, F5 copy with progress, cancel, conflict dialog. Mobile emulation (one Android phone profile in Chromium): swipe between tabs, swipe past last tab creates a tab, long-press selection, range selection, drag to tab and action dialog, clipboard paste |

**UI test selectors** (owner decision; details and the `data-testid` registry in `docs/testing.md`). End-to-end and component tests must survive refactoring of components and a change of UI framework, as long as the UI stays a web UI:

1. Elements are found by accessibility role and accessible name (`getByRole`, `getByLabel`), and by `data-testid` only where an element has no meaningful role or name (a panel, a file row, the tab strip, the "+ New tab" page).
2. Forbidden: CSS classes, DOM structure (nesting, child order), XPath, internal component names, and texts that are not the element's accessible name. A lint rule enforces this for Playwright and component tests.
3. `data-testid` values are part of the UI contract: kebab-case by meaning, not appearance (`file-panel-left`, `tab-strip`, `file-row`, `jobs-drawer`, `new-tab-page`), listed with a description in `docs/testing.md`; changing or removing one requires updating `docs/testing.md` in the same commit (a test checks code and registry agree).
4. Tests run with the UI language fixed to English. If more locales are added, tests for them check only that translations exist, not behaviour.
5. All end-to-end selectors and interactions live in a page object layer (`e2e/pages/`: `FilePanel`, `TabStrip`, `JobsDrawer`, `ClipboardBar`, `ActionDialog`, ...). Specs use only page objects, never selectors, so a UI change touches only page objects.
6. When an element cannot be found by role, treat it as an accessibility bug and fix the accessibility; do not add a `data-testid` by reflex.

### 15.3 Coding conventions

- TypeScript `strict`, plus `noUncheckedIndexedAccess` and `exactOptionalPropertyTypes`. No `any` (lint error). No non-null assertions outside tests.
- Named exports only. One concept per file. A file over about 300 lines is a signal to split.
- Expected failures are `Result` values; exceptions only for bugs.
- zod only at boundaries: transport, IPC, plugin RPC, configuration, reading stored JSON.
- Port interfaces live in `application/src/ports/`. Implementations are named after their technology (`LocalVfsProvider`, `SqliteJobRepository`, `ForkProcessLauncher`).
- Time and ids are always injected (`Clock`, `IdGenerator`) so tests are deterministic.
- Structured logging with `jobId` and `pluginId` fields. Never log file contents or secrets.
- Conventional Commits.
- UI tests follow the selector rules of 15.2: role and accessible name first, documented `data-testid` second, through page objects; never CSS classes, DOM structure, XPath or non-accessible texts.

### 15.4 Architecture enforcement

- dependency-cruiser rules mirror section 4.1 exactly.
- Lint import restrictions (Biome `noRestrictedImports`) block `node:*`, `react`, `zod` and I/O libraries in `domain` and `application`, and blocks browser I/O APIs outside `apps/web/src/infrastructure/`.
- CI fails on any violation.

### 15.5 Documentation

- `docs/architecture.md` is updated in the same change that alters the architecture.
- ADRs (context, decision, consequences) for significant decisions. Write these in M0: ADR-0001 stack and versions, ADR-0002 process per job, ADR-0003 plugin execution contexts, ADR-0004 VfsPath model, ADR-0005 single database writer, ADR-0006 future desktop shell (Electron) and deployment-agnostic plugins, ADR-0007 job coordination in the application layer.
- The plugin authoring guide (`docs/plugins.md`) is written together with the SDK in M5.

---

## 16. Milestones and acceptance criteria

**M0: Foundation**
Monorepo, tooling, `pnpm check`, dependency rules with a failing fixture, `AGENTS.md`, `CLAUDE.md`, initial ADRs, CI (GitHub Actions), empty apps that start, Dockerfile skeleton.
Accept when: `pnpm check` is green; the violation fixture makes CI fail; `docker build` succeeds; `GET /api/v1/health` returns OK.

**M1: Domain and read path**
`VfsPath`, `Entry`, roots from configuration, `LocalVfsProvider` (list, stat, read), read use cases, HTTP endpoints, `IdentityProvider` port with `SingleUserIdentityProvider`, CSRF and `Origin` checks, security tests.
Accept when: listing a generated 10,000-entry directory takes under 500 ms in the integration test; all traversal tests pass; mutating requests without the CSRF header or with a foreign `Origin` are rejected.

**M2: Desktop UI, read-only**
`web-core` workspace model; dual layout with tabs; keyboard navigation and selection; sorting; quick search; path bar; virtualized list; UI strings through i18next (English); download; personal settings stored in `/config/users/<userId>/settings.json` (keymap, view defaults) with the atomic JSON store.
Accept when: Playwright keyboard suite passes in Chromium.

**M3: Background jobs**
Supervisor, worker, IPC protocol, all core operations, plan builder and validator, in-memory `PlanStore` with expiry and caps, SQLite job storage on `node:sqlite`, conflict handling, progress over WebSocket, cancellation escalation, restart recovery, jobs drawer, F5/F6/F7/F8, rename, upload.
Accept when: the job isolation suite (crash, hang, cancel, restart, conflict) passes; closing and reopening the browser shows correct job state.

**M4: Mobile layout and clipboard**
Layout and input policy, single layout tab strip, scroll-snap tab paging, phantom pages, long-press selection, bottom action bar, clipboard drafts (copy, cut, paste, repeat, add), drag to tab and action dialog (desktop and mobile), folder picker, saved tab sets, PWA manifest and share target.
Accept when: the mobile Playwright suite passes on the emulated Android profile; resizing a desktop window across the breakpoint keeps all tabs and selection.

**M5: Plugins**
Manifest schema, plugin manager, plugin host process (lazy activation, idle shutdown, backoff, auto-disable), plugin tasks as jobs, plan preview, declarative contributions (commands with recommended keys, columns, forms, reports), plugin pages in sandboxed iframes with the `postMessage` SDK, VFS providers with mounted roots (open, nested, idle closing, copy out in workers), plugin operations (`pluginOperation` steps with declared outputs), install, upgrade and uninstall with staging and controlled restart (both modes, cancellable), enable and disable UI, published SDK package and plugin template, plugin authoring guide. Built-in plugins: text viewer, image viewer, checksum (a task that returns a report).
Accept when: a plugin is installed from a package and removed without rebuilding the application, with a controlled restart; disabling and enabling works without a restart; killing a plugin host does not affect the UI or running jobs; the movie-organizer contract test passes; the fake archive plugin contract test passes all four actions (browse, copy out, pack, unpack) without core changes; a viewer page in an iframe receives the theme and a file and forwards Escape to the app.

**M6: Hardening and release**
CSP, upload limits, final Docker image (PUID/PGID, health check), README with a docker-compose example where fdash sits only on an internal network behind a reverse proxy with Authelia forward authentication, performance and accessibility passes.
Accept when: `docker compose up` on a clean machine works end to end following only the README.

**Backlog after v1:** movie organizer plugin, archive plugin (zip, tar, 7z; browse, copy out, pack, unpack on the M5 provider and operation APIs; writable mounts later), trash and undo, remote VFS providers, thumbnails, folder download as zip, desktop application, identity from proxy headers (Authelia) and multiple users with permissions.

---

## 17. Deferred decisions

- How the Electron application launches worker and plugin processes (utility processes or `child_process.fork` in Node mode), and its transport (`IpcCoreClient` or Fastify bound to localhost).
- Exact use of the Node.js permission model for plugin processes.
- Trash design (per-root `.fdash-trash` folder or none).
- Streaming listings for directories with hundreds of thousands of entries.
- Encryption at rest for plugin secrets.
- Plugin distribution beyond zip upload (URL install, registry).

---

## 18. Glossary

| Term | Meaning |
|---|---|
| Root | Configured top-level location, usually a mounted volume, or a mounted root |
| Mounted root (mount) | A file opened as a read-only folder by a plugin VFS provider; root id `<source>//<providerId>` |
| VFS provider (plugin) | Plugin code that presents a file (an archive) as a directory tree |
| VfsPath | Root id plus relative path segments; the only path type in the core |
| Entry | A file, directory, symlink or other item in a listing |
| Operation | One filesystem mutation (mkdir, copy, move, rename, delete, writeFile, pluginOperation) |
| Plugin operation | Plugin code run as a plan step in a worker; writes only its declared outputs through core streams |
| Plan | Validated list of operations with a conflict policy, executed as a job |
| Job | Background execution of a plan or plugin task in its own worker process |
| Draft | Clipboard job with sources but no target yet |
| Step | One concrete unit of work inside a job, recorded for progress and resume |
| Supervisor | Server component that schedules, monitors and kills workers |
| Worker | OS process executing one job |
| Plugin host | OS process running one plugin's short calls |
| Plugin task | Long plugin work executed as a job in a worker |
| Contribution | Something a plugin adds declaratively: command, column, setting, VFS provider, operation, viewer or side panel page |
| Action | Declarative result of a plugin command (show message, open form, start task, submit plan) |
| Panel / Tab | Workspace model; one panel holds several tabs |
| Layout | Single (one tab strip) or dual (two panels), chosen from available width |
| Target | Destination folder of copy or move, resolved by `TargetResolver` |
