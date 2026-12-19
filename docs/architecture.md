# Architecture

Living overview of fdash, kept in sync with the code. Update it in the same change that alters the
architecture. The target design is `brief.md`; this file describes what exists.

## Current state (M0, phase B step 1)

All packages of brief section 4 exist with a public API. Working end to end: configuration, the roots
overview through every layer (web UI, `CoreClient`, HTTP, `ListRoots`, `RootRegistry`), the worker
protocol skeleton, and probes for processes, `node:sqlite` and the permission model. File access
(`LocalVfsProvider`), plans, jobs, the WebSocket and plugins arrive in M1 to M5.

## Processes

```
browser ──HTTP /api/v1──▶ server (apps/server)        one process, the only writer of SQLite and JSON state
                            │  createCore()  ◀── ports, wired in main.ts (composition root)
                            │  Fastify transport (thin)
                            ├─fork + IPC──▶ worker (apps/worker)        one per running job (M3)
                            └─fork + IPC──▶ plugin host (apps/plugin-host) one per plugin, --permission (M5)
```

- Children are started by `ForkProcessLauncher`: own process group on POSIX, killed with
  `kill(-pid)`, explicit environment, zod-validated JSON messages. A worker exits when its IPC
  channel disconnects (ADR-0002).
- Plugin hosts run under the Node permission model (ADR-0003).

## Packages and dependencies

Dependencies point inwards and are enforced by dependency-cruiser (`tooling/architecture`), with one
generated violation test per forbidden pair or category.

| Package                           | Contains today                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `domain`                          | `Result`, `DomainError` codes, ids, `EntryName`, `VfsPath` (also in nested mounted roots), mount helpers (`mount.ts`), case-aware `pathKey` and `pathContains`, partial file names, `Root`, `Entry`, `Operation`, `Plan`, `PlanBuilder`, `PlanValidator`, `Job` and its state machine, `StepRef`, identity                                                                                                                                         |
| `application`                     | All ports (`src/ports/`, TSDoc with promises, errors and invariants, including `ApplicationLifecycle`, `PluginPackageManager`, `PluginHostPool`), `ListRoots`, the restart state model (`restart.ts`), the mount lifetime model and `RootResolver` (`mounts/`), provider detection, settings, job and plugin types; `testing` entry with in-memory fakes (VFS, root registry, repositories, plan store, worker pool, clock, ids, logger, identity) |
| `contracts`                       | zod schemas: common types and error codes, entries, plans, jobs, settings, restart state (`system.ts`), HTTP route table (`routes`), WebSocket messages, worker protocol, `fdash.yaml`; plugin manifest, RPC, runtime interfaces, iframe protocol and plugin DTOs as M5 drafts                                                                                                                                                                     |
| `adapters-node`                   | `loadConfig` (yaml plus `FDASH_*` overrides), `PinoLogger`, `SystemClock`, `UuidV7IdGenerator`, `SingleUserIdentityProvider`, `InProcessEventBus`, `LocalRootRegistry` (file access in M1), `ForkProcessLauncher`, `ProcessExitLifecycle` (restart is exit code 75); the `./server` entry (`SqliteDatabase`) is importable only by `apps/server` (rule `single-writer`)                                                                            |
| `job-runtime`                     | `WorkerRuntime`: ready, validation, heartbeat, exit on disconnect; `start` answers `UNSUPPORTED` until M3                                                                                                                                                                                                                                                                                                                                          |
| `plugin-sdk`                      | `server` entry (runtime interface types) and `web` entry (iframe protocol types) with the API version (M5)                                                                                                                                                                                                                                                                                                                                         |
| `web-core`                        | Workspace model (two panels, tabs, cursor, selection) as pure reducers, `CoreClient` port, `CommandRegistry`, workspace commands                                                                                                                                                                                                                                                                                                                   |
| `ui-kit`                          | `RootList`, `StatusMessage` (props in, events out); component tests with Testing Library by role                                                                                                                                                                                                                                                                                                                                                   |
| `apps/server`                     | `core/bootstrap.ts` (`createCore`, transport-agnostic), `transport/http` (contract-driven `registerRoute`, one error-to-status table, CSRF header and Origin check, SPA fallback), `main.ts`                                                                                                                                                                                                                                                       |
| `apps/worker`, `apps/plugin-host` | Process entry points                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `apps/web`                        | React SPA; `infrastructure/HttpCoreClient` (the only place with `fetch`); TanStack Query                                                                                                                                                                                                                                                                                                                                                           |

## Request path (example: list roots)

1. `RootsView` (React) asks `CoreClient.listRoots()` through TanStack Query.
2. `HttpCoreClient` calls `GET /api/v1/roots` and validates the body with `routes.listRoots.response`.
3. `registerRoute` resolves the identity (`IdentityProvider`), calls `ListRoots.execute(identity)`,
   maps domain `Root` to `RootDto` and validates the response against the same schema.
4. `ListRoots` reads `RootRegistry`; `LocalRootRegistry` holds roots from configuration. OS paths
   never leave the adapter.

## Boundaries and conventions

- Workspace packages export TypeScript source under the `@fdash/source` condition (Vitest, Vite,
  `node --conditions=@fdash/source` in development) and compiled `dist` for production (ADR-0009).
- Pure packages (`domain`, `application`, `web-core`) compile with `lib: es2024` and no host types, so
  any use of a host API is a compile error.
- Errors: domain `Result` values inside the core; one table maps error codes to HTTP statuses;
  a test asserts the domain and contract error code lists are identical.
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

An archive opened as a folder is a mounted root whose id is derived from its source file and the
provider (`media:/a.zip//acme-zip.zip`, ADR-0004), so paths in tabs and jobs recreate it after a
restart. `RootResolver` (application) reaches configured roots through `RootRegistry` and opens
mounts through the `PluginVfsProviderFactory` port; the pure mount table keeps them open while a
client, a job or a nested mount holds them. A `pluginOperation` plan step lets plugin code write
only its declared outputs through core streams into partial files (ADR-0003). Plugin UI is a plain
HTML page in a sandboxed iframe that talks to fdash only through `postMessage`. The adapters (plugin
host provider factory, worker plugin loading) arrive in M5.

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
