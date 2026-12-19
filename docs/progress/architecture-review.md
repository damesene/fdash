# Architecture review: M0 foundation

Independent review against `docs/brief.md` and `docs/decisions-log.md`. Inputs: all code under
`packages/*/src`, `apps/*/src`, `apps/web`, `tooling/`, root configuration, `Dockerfile`,
`.github/workflows/ci.yml` and `e2e/`. The implementer's ADRs, `docs/architecture.md`,
`docs/progress/*` and `AGENTS.md` were deliberately not read.

Date: 2026-12-19. Commit reviewed: `8c65ca7` plus the uncommitted working tree (`Dockerfile`,
`.github/`, `turbo.json`, `.dockerignore`, changes to `package.json` and `apps/server/package.json`).

## Summary

**Verdict: acceptable foundation, with changes required before M1 and M3 start.** The layering is
real and enforced (dependency-cruiser, tsconfig `lib`/`types` per layer, a generated violation suite),
the pure layers are clean, the port set matches brief 6.1 closely, `pnpm check` is green (425 tests,
about 15 s) and there are no `any`, `@ts-ignore` or unexplained suppressions. The defects are in the
seams that only become visible when a second implementation is imagined: where the core bootstrap and
the transport logic live (desktop), what the worker protocol assumes about roots and temporary files
(SFTP, security), what the `VfsProvider` and `PluginGateway` ports cannot yet express (M3 copy
semantics, plugin lifecycle, shared host), and case-insensitive roots in the domain validator
(Windows, macOS).

| Severity | Count |
| -------- | ----- |
| Blocker  | 0     |
| Major    | 6     |
| Minor    | 21    |
| Nit      | 13    |

Scenario verdicts (details in "Change scenarios"):

| Scenario                             | Verdict                                                                                                |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| a. Proxy header identity, multi-user | Almost clean. Two small defects: `/health` resolves identity; `UserId` format vs real usernames.       |
| b. SFTP `VfsProvider`                | **Defect.** Worker protocol is local-only (`osPath`, OS `tempPath`); `VfsProvider` lacks lifecycle.    |
| c. Electron with `IpcCoreClient`     | **Defect.** Core bootstrap and request handling live inside `apps/server`; `CoreClientError` has HTTP. |
| d. SQLite replaced by PostgreSQL     | Clean: adapter plus composition root (plus an additive config key).                                    |
| e. Desktop-only plugin command       | Possible with additive changes; web-core `Platform` port and host info in contracts are missing.       |
| f. One shared plugin host            | **Defect.** `PluginGateway` has no lifecycle; plugin hosting policy has no application-layer home.     |
| g. Windows paths and permissions     | **Defect** in the domain: case-insensitive comparison is ignored by `validatePlan` and draft dedupe.   |

## Checklist

| Item                                                | Result                                                                                                                                                                                                                                                                                                                                                                                                                |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Dependency rule and allowed imports (brief 4.1)     | Pass. `tooling/architecture/src/rules.ts` mirrors the table exactly; `rules.test.ts` proves every rule fails on a violation; `depcruise` clean (166 modules). Gap: Biome `noRestrictedImports` for `domain`/`application` required by brief 15.4 is absent (F-17); `ui-kit` may call `fetch` (F-17).                                                                                                                  |
| Ports and adapters                                  | Pass for what exists. All outside interaction in M0 code goes through ports (`Clock`, `IdGenerator`, `Logger`, `RootRegistry`, `IdentityProvider`, `ProcessLauncher`). Port gaps for later milestones: F-03, F-04.                                                                                                                                                                                                    |
| Pure layers free of Node, DOM, zod                  | Pass. `pure.json` has `lib: es2024`, `types: []`; depcruise forbids builtins and third party in `domain`/`application`; `CancellationSignal` replaces `AbortSignal`.                                                                                                                                                                                                                                                  |
| One writer to persistent state                      | Pass by convention, not enforced: `SqliteDatabase` is exported from the `adapters-node` entry that `apps/worker`, `apps/plugin-host` and `job-runtime` may import (F-14).                                                                                                                                                                                                                                             |
| Contracts shared and validated on both sides        | Pass for HTTP (server validates input and output in `register-route.ts`, client validates in `http-core-client.ts`) and worker IPC (worker side in `worker-runtime.ts`; supervisor side arrives with `WorkerPool` in M3). Config validated at load. WS schemas exist, no transport yet. `RouteContract` cannot describe streaming routes (F-19).                                                                      |
| Commands, not handlers in components                | Partial. `CommandRegistry` and workspace commands exist in `web-core`, but `RootsView` calls `CoreClient` inside a component and `onOpen` is a no-op instead of a command (F-16).                                                                                                                                                                                                                                     |
| Pure workspace model                                | Pass (pure reducer, invariants tested). Shape diverges from brief 11.2 (F-26).                                                                                                                                                                                                                                                                                                                                        |
| Plugins only via SDK                                | Pass structurally (depcruise rule, Biome import bans for `plugins/**`, `templates/plugin/**`). No plugin exists yet.                                                                                                                                                                                                                                                                                                  |
| Result vs exceptions                                | Pass. Throws only for programmer errors (`numberedName`, `LocalRootRegistry`, `unwrap`, `activeTab`). One future risk: `CommandRegistry.register` throws on a duplicate id, which becomes external input with plugins (F-32).                                                                                                                                                                                         |
| Testability with in-memory adapters                 | Pass. `@fdash/application/testing` has `InMemoryVfs`, `InMemoryJobRepository`, `InMemoryPlanStore`, fakes for scheduler, pool, watcher, identity, clock, ids. The HTTP test wires the real transport over in-memory adapters. One fake breaks its port promise (F-24).                                                                                                                                                |
| Identity everywhere (`ownerId`, `IdentityProvider`) | Pass. Every route resolves identity; `Job`, `TabSet`, `PlanStore`, `UserSettingsRepository`, `TabSetRepository` carry or require the owner; `ListRoots` takes the identity. Risky default in `JobListFilter` (F-22); `/health` should not need identity (F-12).                                                                                                                                                       |
| Job coordination in application                     | Pass for M0: `JobScheduler` and `WorkerPool` ports with a clean split (`worker-pool.ts:66-89`). `JobCoordinator` itself is M3.                                                                                                                                                                                                                                                                                        |
| Deployment-agnostic core                            | Pass for the core. OS paths only in config, `LocalRootRegistry` and the worker protocol. Desktop reuse is blocked by placement of the bootstrap (F-01).                                                                                                                                                                                                                                                               |
| Security (brief 12, M0 scope)                       | CSRF header plus Origin check present and tested; scheme ignored (F-15). Bind address defaults to `127.0.0.1` with a warning; Docker sets `0.0.0.0`. No OS paths in `RootDto` (tested); error `details` pass through unfiltered (F-18). Children get an explicit environment (`fork-process-launcher.ts:28`), untested (F-24). Worker-announced `tempPath` is an arbitrary OS path the supervisor will delete (F-02). |
| TSDoc quality of ports                              | Good for core ports (`VfsProvider`, `WorkerPool`, `JobRepository`, `PlanStore`, `IdentityProvider` list promises and error codes). Weak: `VfsProvider.read` ("`NOT_A_DIRECTORY`-style errors", F-29); `ProcessLauncher.spawn` does not say what a spawn failure looks like; plugin ports have no error contracts (draft).                                                                                             |
| Tests assert behaviour                              | Pass. Domain property tests, real-process probes (process group kill, orphan exit, permission model), CSRF and Origin tests, DTO tests that assert no OS path leaks. Gaps listed in F-24.                                                                                                                                                                                                                             |
| `any`, `@ts-ignore`, suppressions                   | Pass. No `any`; two `biome-ignore` comments, both with reasons (`sqlite-database.test.ts:81`, `test-support/temp-dir.ts:18`); ESLint enforces descriptions on `@ts-expect-error`.                                                                                                                                                                                                                                     |

## Contract consistency

Domain types, `@fdash/contracts`, the HTTP route table, the worker protocol, the config schema and the
application ports were compared field by field.

Consistent:

- Error codes: `DOMAIN_ERROR_CODES` (domain) and `ERROR_CODES` (contracts) are identical and a test
  enforces it together with full coverage of `HTTP_STATUS_BY_CODE`
  (`create-http-server.test.ts:161-165`).
- Job statuses, conflict policies, conflict resolutions, operations (with `contentBase64` for
  `writeFile`), plan origin, progress and question shapes match the domain one to one.
- Time unit is milliseconds since the epoch everywhere (`Clock.now(): number`, `TimestampSchema`,
  `Entry.mtimeMs`).
- Path format is the `rootId:/a/b` string on every wire; only the domain parses it.

Mismatches:

| #   | Where                                                                                                         | Mismatch                                                                                                                                                                                                          | Finding |
| --- | ------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| C1  | `contracts/src/entries.ts:22`, `common.ts:22`                                                                 | `mtimeMs` must be a non-negative integer; Node's `Stats.mtimeMs` is fractional and pre-1970 files are negative. Response validation would answer `PROTOCOL_ERROR` for real directories in M1.                     | F-13    |
| C2  | `contracts/src/plans.ts:26` vs `application/src/ports/plan-store.ts:13-20`                                    | `PlanDto.expiresAt` exists, but `PlanStore.get` returns only a `Plan`; the transport has no source for it.                                                                                                        | F-21    |
| C3  | `contracts/src/jobs.ts:67` vs `domain/src/job.ts:64-81`, `ports/job-scheduler.ts`                             | `JobDto.question` exists, but neither `Job`, `JobRepository` nor `JobScheduler` exposes the pending question, so `GET /jobs/:id` after a reload cannot fill it.                                                   | F-21    |
| C4  | `contracts/src/jobs.ts:56-72` vs `domain/src/job.ts:72`                                                       | `JobDto` has no `task`; a `pluginTask` job would show only its label.                                                                                                                                             | F-21    |
| C5  | `domain/src/ids.ts:16,42-44`, `contracts/src/common.ts:19`, `settings.ts:4`                                   | `UserId` and `UserDto.id` must match `[A-Za-z0-9_-]{1,64}`; Authelia `Remote-User` values such as `jane.doe` or `jane@example.org` fail, and `/me` would answer `PROTOCOL_ERROR`.                                 | F-20    |
| C6  | `contracts/src/config.ts:58` vs `application/src/instance-config.ts:17`                                       | Config key `plans.maxWriteFileKilobytes` becomes `InstanceConfig.jobs.maxWriteFileBytes`: different section and unit. Conversion is correct (`load-config.ts:132`), the naming is not.                            | F-35    |
| C7  | `contracts/src/http/route.ts:9-18` vs `routes.ts:98-119`                                                      | `RouteContract` says `response: null` means 204; `content` (200 with a byte stream) and `upload` (raw body) are declared with the same shape as JSON routes.                                                      | F-19    |
| C8  | `contracts/src/ipc/worker-protocol.ts:21-25`                                                                  | `WorkerRootSchema` hard-codes `osPath`: only local roots can be described to a worker.                                                                                                                            | F-02    |
| C9  | `contracts/src/ipc/worker-protocol.ts:76` vs `application/src/ports/worker-pool.ts:30`                        | `stepStarted.tempPath` is an unvalidated OS path that the supervisor deletes on kill; the port's `WorkerEvent.stepStarted` drops it, so the contract between pool and coordinator is silent on how it is checked. | F-02    |
| C10 | `contracts/src/plugins/manifest.ts:9`, `plans.ts:15`, `worker-protocol.ts:32`, `application/src/plugins.ts:9` | Plugin ids are validated by `PLUGIN_ID_PATTERN` in the manifest but are any string in `PlanOrigin`, `WorkerJob.task` and every application plugin type.                                                           | F-33    |
| C11 | `domain/src/entry.ts:18-22` vs brief 5.2 and 7.5                                                              | Brief: `symlinkTarget?`, and links may point "inside a root" (any root). Domain: `symlink.target` only when inside the same root. Not in the decisions log.                                                       | F-37    |
| C12 | `contracts/src/common.ts:9,17` vs `domain/src/ids.ts:14`                                                      | Root id pattern defined three times (twice in contracts, once inline in a regex literal) without an equality test like the one for error codes.                                                                   | F-34    |
| C13 | `plugin-sdk/src/version.ts:2` vs `contracts/src/plugins/manifest.ts:28`                                       | Comment says plugins declare `fdash.apiVersion`; the manifest field is `sdk`.                                                                                                                                     | F-36    |
| C14 | `application/src/ports/vfs-provider.ts:50` vs `testing/in-memory-vfs.ts:162`                                  | Port says reading a folder fails with "`NOT_A_DIRECTORY`-style errors"; the reference fake returns `VALIDATION_ERROR`. There is no defined code.                                                                  | F-29    |

## Change scenarios

The rule applied: a change outside adapters, a composition root, a new adapter or a new app is an
architecture defect. Additive schema changes in `@fdash/contracts` that a new adapter needs for its
own configuration are noted but not counted as defects; changes to existing wire shapes are.

### a. `ProxyHeaderIdentityProvider` and multiple users

Files that change:

- New: `packages/adapters-node/src/identity/proxy-header-identity-provider.ts` (+ test, + export in
  `src/index.ts`). Reads `remote-user` only when `RequestMeta.remoteAddress` is in a trusted list;
  `trustProxy: false` in `create-http-server.ts:25` already makes `request.ip` the proxy address.
- `packages/contracts/src/config.ts`: additive keys (`identity.mode`, `identity.header`,
  `identity.trustedProxies`).
- `apps/server/src/main.ts`: choose the provider.

Defects found:

1. `register-route.ts:83-89` resolves identity for every route, including `health`
   (`routes.ts:44`). A provider that rejects requests without the header turns the Docker
   `HEALTHCHECK` and the CI health probe into 403. Fixing it later touches `contracts` (route
   metadata) and the transport. F-12.
2. `UserId` format (C5) rejects ordinary usernames. Either the domain pattern changes later (inner
   layer) or the provider maps external names to safe ids. The latter is correct, because `UserId`
   becomes a directory name in `/config/users/<userId>/`, but the port does not say so. F-20.

Not defects but worth noting: `JobListFilter.ownerId` is optional and means "all owners" (F-22);
per-user root permissions will need a new application port (`AccessPolicy`) and a change to
`ListRoots` and other use cases, which is a new feature rather than a structural problem; browser
workspace storage is per device, not per user.

Verdict: adapter plus composition root, after F-12 and F-20 are fixed.

### b. SFTP `VfsProvider`

Files that change:

- New: `SftpVfsProvider` (in `adapters-node` or a new `adapters-sftp` package) and a
  `CompositeRootRegistry` (or a provider factory) replacing `LocalRootRegistry` in `main.ts`.
- `packages/contracts/src/config.ts`: `RootConfigSchema` becomes a discriminated union on `type`
  (`local` default, `sftp` with host, port, user, credential reference). Additive if the default is
  kept.
- `packages/contracts/src/ipc/worker-protocol.ts` and `packages/job-runtime`: **defect.**
  `WorkerRootSchema` (`worker-protocol.ts:21-25`) carries only `osPath`, so the worker cannot be told
  about a non-local root; the worker's provider construction would have to learn SFTP too.
- `stepStarted.tempPath` (`worker-protocol.ts:76`) is an OS path the supervisor deletes. For SFTP
  the temporary file is remote and cannot be removed by the server through an OS path. **Defect**
  (and a security problem, F-02).
- `packages/application/src/ports/vfs-provider.ts`: **defect.** No lifecycle (`dispose()` to close
  connections at shutdown and at worker exit) and no metadata primitives needed by brief 7.5 for any
  provider (set mtime, set mode, create symlink, read link target). These will force a change to an
  inner-layer port during M3 (F-03).
- Credentials: a `pluginTask` job runs plugin code in a worker (brief 8.1). If that worker receives
  SFTP credentials so that `t.fs` can read the root, plugin code can read them, because process
  isolation is not a sandbox (brief 8.8). Plugin task VFS access should be proxied through the
  supervisor over IPC (F-06).

Verdict: not achievable with adapter-only changes today. Fix F-02 and F-03 before M3.

### c. Electron desktop with `IpcCoreClient`

Files that change:

- New: `apps/desktop` (main process composition root, `ipcMain` transport, renderer entry with
  `IpcCoreClient` implementing `web-core`'s `CoreClient`), plus an entry in
  `tooling/architecture/src/rules.ts` (expected).
- **Defect:** `apps/server/src/core/bootstrap.ts` holds `createCore` and the `Core` type. Brief 14.2
  says the desktop app reuses the core bootstrap; the only way today is an app importing another app
  (`apps/desktop` → `apps/server`), which the rule table does not allow for any app and which drags
  in Fastify. F-01.
- **Defect:** everything a transport does besides HTTP mechanics is in `apps/server/src/transport/http`:
  input validation against contracts (`register-route.ts:107-125`), identity resolution
  (`register-route.ts:83-89`), DTO mapping (`mappers.ts`), output validation
  (`register-route.ts:55-66`). An IPC transport would duplicate all of it. F-01.
- **Defect (small):** `CoreClientError` has `status: number` (`web-core/src/ports/core-client.ts:10`),
  an HTTP status in a transport-neutral port; `IpcCoreClient` would have to invent one. F-11.
- `apps/web/src/main.tsx` stays the web composition root; `App` takes the client as a prop, which is
  good.
- Missing pieces that later milestones must design transport-neutrally: file content and upload URLs
  (`<img src>`, downloads) need a `CoreClient.contentUrl(path)` analogue of `pluginAssetUrl`; events
  need a `CoreClient.subscribe(...)` rather than a raw WebSocket.

Verdict: blocked by the placement of bootstrap and request handling. Fix F-01 and F-11 before M1
adds the 25 remaining routes.

### d. SQLite replaced by PostgreSQL

Files that change:

- New: `PostgresJobRepository`, `PostgresPluginKvStore` (new `adapters-postgres` package, so the
  `pg` dependency stays out of workers).
- `packages/contracts/src/config.ts`: additive `database.url`.
- `apps/server/src/main.ts`: choose the repositories.

Repository ports are asynchronous and return `Result` (`job-repository.ts:26-55`,
`plugin-kv-store.ts`), storage formats are adapter-owned (decisions log), `SqliteDatabase` is used by
nothing outside `adapters-node`. No inner-layer change.

Verdict: clean. Minor note: nothing prevents the worker from importing `SqliteDatabase` today (F-14).

### e. A plugin command that exists only in the desktop app

Files that change:

- Plugin: manifest `when: "host == 'desktop'"` (works with the draft schema, `manifest.ts:15`).
- `packages/web-core`: when-clause evaluator (M5) needs `host` and capability keys. Brief 11.1 lists a
  `Platform` port in `web-core/ports`; it does not exist yet. New port in a frontend inner layer
  (acceptable now, a defect if M5 adds keys ad hoc).
- `packages/contracts`: the UI has no way to learn the core's host and capabilities (no route, no
  field in `/me` or `/health`). Additive.
- `packages/application/src/plugins.ts:33-39`: if the command must reveal a file in the OS,
  `PluginAction` has no platform action, and plugin host to core RPC methods are not defined
  (`rpc.ts:26-32` lists only core to host). Adding an action later is an inner-layer change. F-27.
- New desktop `Platform` adapter implementing the existing `application/src/ports/platform.ts`.

Verdict: achievable with additive contract changes, provided F-27 is settled when the plugin
contracts are finalised.

### f. One shared plugin host process for all plugins

Files that change, if done with the current ports:

- New `SharedPluginHostGateway` adapter implementing `PluginGateway`.
- `packages/contracts/src/plugins/rpc.ts`: requests need a `pluginId` routing field; `params` is
  `unknown`, so this is a contract change, not free. (Draft, cheap to fix now.)
- **Defect:** `PluginGateway` (`plugin-gateway.ts:11-23`) has only `invokeCommand` and
  `computeColumn`. Brief 8.4 lifecycle (lazy activation, idle shutdown, disable stops the host,
  restart with backoff, three crashes in ten minutes disable the plugin) has no port and no
  application-layer owner. `DisablePlugin` cannot stop a host through any port. If the policy lands
  in the per-process adapter (as the brief's "PluginManager implements PluginGateway" suggests), a
  shared-host adapter must re-implement it, and crash attribution changes (one crash affects all
  plugins). This is exactly the problem ADR-0007 solved for jobs. F-04.
- The Node permission model is per process; a shared host cannot give each plugin its own
  `--allow-fs-read` set. `ProcessPermissions` (`process-launcher.ts:5-11`) is per spawn. This is a
  security trade-off the swap must surface, not hide.

Verdict: not adapter-only today. Fix F-04 while the plugin ports are still drafts.

### g. Windows paths and permissions

Files that change:

- `LocalVfsProvider` (M1): `node:path` handling, reserved names and trailing dots as `INVALID_NAME`,
  real capability probing (replace the platform guess in `local-root-registry.ts:31-38`).
- `ForkProcessLauncher`: on `win32` `child.kill` kills only the child, not its tree
  (`fork-process-launcher.ts:98-102`); a Windows launcher needs job objects or `taskkill /T`.
  Adapter-only.
- `WorkerPool.cleanupOrphans`: no `/proc`; adapter-only (port says "identified safely").
- **Defect:** the domain compares paths exactly in `validatePlan` (`plan-validator.ts:66-75` keys by
  `toString()`, `vfs-path.ts:95-101` `contains`) and in draft dedupe (`job-factory.ts:78-88`), even
  though `RootCapabilities.caseSensitive` is passed in. On a case-insensitive root two operations
  writing `Movie.mkv` and `movie.mkv` both validate, and the second overwrites the first; copying
  `a:/Foo` into `a:/foo/x` is not detected as `CYCLE`. Fixing this later changes `domain`. F-05.
- Config: `parseCompactRoots` handles `C:\data:ro`; `RootConfig.path` is a free string. Fine.
- Worker protocol `osPath` and `tempPath` are plain strings, fine for Windows; see F-02 for why
  `tempPath` should not be an OS path at all.

Verdict: adapter-only except F-05.

## Findings

Ordered by severity. "Defect" marks findings that would force a change outside adapters or a
composition root in one of the scenarios.

### Major

**F-01 (major, defect c). Core bootstrap and transport-neutral request handling live in `apps/server`.**
Location: `apps/server/src/core/bootstrap.ts:1-34`, `apps/server/src/transport/http/register-route.ts:72-125`,
`apps/server/src/transport/http/mappers.ts:1-12`.
What: `createCore`/`Core` are in an app; request validation against contracts, identity resolution,
DTO mapping and response validation are Fastify-specific code.
Why: brief 14 item 2 and 14 intro: the desktop app reuses the core bootstrap with a different
transport. Apps must not import apps; an IPC transport would duplicate validation and mapping for
about 28 routes, and the two copies would drift.
Fix: move `createCore` (it takes only ports) into a new package, for example `packages/core-api`
(allowed: `domain`, `application`, `contracts`), together with a transport-neutral dispatcher:
`handle(routeName, { params, query, body }, requestMeta): Promise<Result<dto>>` built from the
`routes` table, plus the DTO mappers. `apps/server` keeps only Fastify glue (headers, CSRF, status
codes, streaming). Add `core-api` to `rules.ts`. Do it before M1 adds the read routes.

**F-02 (major, defect b, security). Worker protocol assumes local roots and lets a worker name any OS path for deletion.**
Location: `packages/contracts/src/ipc/worker-protocol.ts:21-25` (`WorkerRootSchema.osPath`),
`:71-77` (`stepStarted.tempPath: z.string()`).
What: roots are described to the worker only by OS location; the supervisor is expected (brief 7.4)
to delete "the temporary file announced in the last `stepStarted`", which the worker supplies as a
free string.
Why: `pluginTask` jobs run plugin code in workers (brief 8.1). A malicious or buggy plugin task can
announce `tempPath: "/config/fdash.db"` and crash; the supervisor then deletes the database. For
SFTP the temporary file is not an OS path at all. Both force a contract change later.
Fix: (1) `WorkerRootSchema` becomes `{ id, capabilities, provider: z.discriminatedUnion("type",
[{ type: "local", osPath }]) }` so new providers are additive, and provider construction in the
worker goes through a factory in `adapters-node`. (2) Replace `tempPath` with
`temp: { path: VfsPathString }`, require the name to match `.fdash-partial-<jobId>-<seq>` and the
parent to be the step's target directory, and have the `WorkerPool` adapter delete it through the
root's `VfsProvider.remove`. Add a contract test that a foreign `temp` is rejected as a protocol
error.

**F-03 (major, defect b). `VfsProvider` cannot express the M3 copy semantics or a provider lifecycle.**
Location: `packages/application/src/ports/vfs-provider.ts:36-84`.
What: no way to preserve mtime or mode (brief 7.5 "Preserve mtime; preserve mode where the provider
supports it"), create a symlink or read its target (7.5 "Symlinks are copied as symlinks"), or close
the provider (`dispose`). `sameDevice(a, b)` is defined per provider, so a same-device rename between
two local roots on one filesystem (7.5 "same device means a single rename") cannot be expressed.
Why: M3 will have to change an inner-layer port that `InMemoryVfs` and every future provider
implement; brief 6.1 says keep ports minimal and stable.
Fix: add now, with TSDoc and `InMemoryVfs` support: `write(path, data, { overwrite, signal,
mtimeMs?, mode? })` or `setTimes(path, mtimeMs)` and `setMode(path, mode)` returning `UNSUPPORTED`
when the capability is false; `symlink(path, target: VfsPath)` and `readLink(path)`; optional
`dispose(): Promise<void>` on `VfsProvider` and `RootRegistry`. Decide cross-root rename explicitly:
either a `RootRegistry.sameDevice(a, b)` or document that cross-root moves are always copy plus
delete.

**F-04 (major, defect f). Plugin lifecycle has no port and no application-layer owner.**
Location: `packages/application/src/ports/plugin-gateway.ts:11-23`, `plugin-registry.ts:10-13`.
What: the gateway exposes only calls. Activation, idle shutdown, stop on disable, backoff and
auto-disable (brief 8.4, 8.10) are not expressible through any port.
Why: brief 8.4 requires that a shared host be possible "by replacing the adapter only". If the policy
lives in the per-process adapter, the shared-host adapter must duplicate it; `DisablePlugin` and
`UninstallPlugin` cannot be implemented as use cases against the current port.
Fix: mirror ADR-0007: an application `PluginCoordinator` owns activation, idle timers, crash
counting, backoff and auto-disable (persisted through `PluginStateRepository`); a `PluginHostPool`
port only starts, calls and stops hosts and reports `exited` events with a `pluginIds` list, so a
shared host can report one crash for several plugins. `PluginGateway` stays the use-case-facing
facade implemented by the coordinator. Add `pluginId` to the JSON-RPC request params schema in
`rpc.ts`.

**F-05 (major, defect g, data safety). Domain ignores case-insensitive roots.**
Location: `packages/domain/src/plan-validator.ts:66-75` (`targets` keyed by `toString()`),
`:94` (`from.contains(to)`), `packages/domain/src/vfs-path.ts:86-101`,
`packages/domain/src/job-factory.ts:78-88`.
What: duplicate-target, removed-path and cycle checks compare segments exactly, although
`PlanValidationContext.roots` already carries `caseSensitive`.
Why: brief 5.1 and 14.4 make case sensitivity a capability; on APFS, NTFS or SMB volumes two
operations writing `A.txt` and `a.txt` pass validation and the second overwrites the first. Fixing
it later changes `domain`.
Fix: add a pure `pathKey(path, caseSensitive)` (simple `toLowerCase()` of segments when false, noted
as an approximation of filesystem case folding) and use it for `targets`, `removed`, cycle detection
and draft dedupe. Add property tests with a case-insensitive root.

**F-06 (major). The plugin task VFS and secrets design is undecided while the worker protocol is being frozen.**
Location: `packages/contracts/src/ipc/worker-protocol.ts:27-45` (worker receives all `roots` with
`osPath` for every job, including `pluginTask`).
What: a `pluginTask` worker would receive every root's OS location (and, with F-02's union, any
credentials), and plugin code runs in the same process.
Why: brief 8.8 says process isolation is not a sandbox; `t.fs` must be read-only and limited, and
plugin secrets must stay server-side. Sending all roots to plugin code widens the blast radius;
retrofitting a proxy changes the protocol.
Fix: decide now (proposed ADR) that `pluginTask` workers get no `roots` and access files through a
read-only `fs.list/stat/read` request channel to the supervisor (new IPC messages), with the Node
permission model denying all filesystem access except the plugin directory. Mark `roots` as present
only for `kind: "plan"` in the schema.

### Minor

**F-07 (minor). `completedSteps` is sent as one array in `start`.**
Location: `worker-protocol.ts:42`, `ports/worker-pool.ts:48-52`, `job-repository.ts:39`.
Why: brief 5.4: a tree can contain millions of files; resuming such a job would load and send
millions of refs in one IPC message and keep them in server memory.
Fix: since walks are sorted (decisions log), send per-operation progress markers or let the worker
query completed refs in batches (`stepsQuery { operationIndex, afterRef, limit }`). Change the port to
a paged `completedStepRefs(jobId, { operationIndex, after, limit })`.

**F-08 (minor). `IdentityProvider.identify` is synchronous.**
Location: `ports/identity-provider.ts:19-21`.
Why: fine for header-based identity, but a provider that validates a token or looks up a user store
needs I/O, and the port is called on every request.
Fix: return `Promise<Result<UserIdentity, DomainError>>` now while there is one caller.

**F-09 (minor). `RequestMeta.headers` flattens multi-valued headers.**
Location: `register-route.ts:134-140`, `ports/identity-provider.ts:7-11`.
Why: a proxy identity provider must reject a request carrying two `Remote-User` headers; after
joining with ", " it cannot tell.
Fix: `headers: Readonly<Record<string, readonly string[]>>`.

**F-10 (minor). The supervisor-side validation of worker messages has no home yet, but the pool contract already promises it.**
Location: `ports/worker-pool.ts:70-77`.
Why: brief 7.3 requires both sides to validate. Only the worker side exists. Not a defect for M0;
listed so the M3 review checks it, including the protocol-version mismatch path.
Fix: none now; M3 acceptance must include an invalid-message test against the real `WorkerPool`.

**F-11 (minor, defect c). HTTP status in the `CoreClient` port.**
Location: `packages/web-core/src/ports/core-client.ts:10`.
Fix: drop `status` from the `api` variant, or rename to optional `httpStatus?: number` documented as
diagnostic only.

**F-12 (minor, defect a). `/health` resolves identity.**
Location: `register-route.ts:83-89`, `contracts/src/http/routes.ts:44`.
Why: brief 9: health check "(no auth)". Any identity provider that rejects requests would fail the
container health check.
Fix: add `identity: "none" | "required"` (default required) to `RouteContract`; `registerRoute`
skips `identify` for `none`; mark `health` as `none`; test it with a provider that always rejects.

**F-13 (minor). `mtimeMs` schema rejects real file times.**
Location: `contracts/src/entries.ts:22`, `common.ts:22`, `jobs.ts:40-41`.
Fix: use `z.number().int()` without `nonnegative` for file times (keep `TimestampSchema` for
server-generated times) and document in `Entry` that adapters truncate to whole milliseconds; add a
contract test with a pre-1970 mtime.

**F-14 (minor). Single writer is a convention only.**
Location: `packages/adapters-node/src/index.ts:11`, `tooling/architecture/src/rules.ts`.
Fix: add a depcruise rule forbidding `apps/worker`, `apps/plugin-host` and `packages/job-runtime`
from reaching `node:sqlite` (`reachable: true`), or split `adapters-node` exports into `.` and
`./server` and forbid `./server` outside `apps/server`. Add the violating case to `rules.test.ts`.

**F-15 (minor). Origin check compares host only.**
Location: `apps/server/src/transport/http/request-guard.ts:35,39`.
Why: with `publicUrl: https://files.example.org`, an `http://files.example.org` origin passes.
Fix: compare `new URL(origin).origin` with `new URL(publicUrl).origin`; without `publicUrl`, compare
host only (scheme is unknown behind a proxy). Add a test.

**F-16 (minor). Component calls `CoreClient` and ignores commands.**
Location: `apps/web/src/app/roots-view.tsx:7-16,31`.
Why: brief 11.1: components use feature hooks and dispatch command ids.
Fix: move the query to `apps/web/src/features/roots/use-roots.ts`; wire `onOpen` to a `navigate`
command through the registry. Also adopt the brief's `features/` and `ui/` folders now.

**F-17 (minor). Lint import restrictions incomplete.**
Location: `biome.json:33-110`.
Why: brief 15.4 requires Biome `noRestrictedImports` for `node:*`, `react`, `zod` and I/O libraries
in `domain` and `application`, and browser I/O restricted outside `apps/web/src/infrastructure`.
Depcruise covers the first, but `packages/ui-kit` (DOM lib, React) can call `fetch` or
`localStorage` with no rule, contradicting "no data fetching" (brief 4).
Fix: add the Biome overrides for `packages/domain/**` and `packages/application/**`; extend the
`noRestrictedGlobals` override to `packages/ui-kit/src/**`.

**F-18 (minor). Error `details` reach the browser unfiltered.**
Location: `apps/server/src/transport/http/error-mapping.ts:28-35`.
Why: brief 5.1 and 12: OS paths never leave adapters. Any adapter that puts `String(error)` from
`fs` into `details` leaks `/data/...` to the UI.
Fix: state in `DomainError`/`VfsProvider` TSDoc that `details` never contain OS paths, and add a
transport test that maps an error carrying an OS-looking string; optionally drop keys named `os*` or
values matching the configured root paths.

**F-19 (minor). `RouteContract` cannot describe streaming routes.**
Location: `contracts/src/http/route.ts:9-18`, `routes.ts:98-119`.
Fix: add `kind: "json" | "stream-out" | "stream-in"` (default `json`) and document the response
headers (`Range`, `Content-Disposition`) for `content`; make `registerRoute` refuse non-JSON
contracts so they get a dedicated handler.

**F-20 (minor, defect a). `UserId` format vs external usernames.**
Location: `domain/src/ids.ts:16,42-44`, `contracts/src/common.ts:19`, `settings.ts:4`,
`ports/identity-provider.ts:13-18`.
Fix: document in `IdentityProvider` that implementations map external names to an opaque,
filesystem-safe `UserId` (for example a registry file or a hash) and put the raw name in
`displayName`; add that contract to `FakeIdentityProvider` (it currently casts any header value,
`fake-identity-provider.ts:24-26`).

**F-21 (minor). DTO fields without a port source.**
Location: C2, C3, C4 above.
Fix: `PlanStore.get` returns `{ plan, expiresAt }`; add `JobScheduler.pendingQuestion(id)` (or keep
the question on `Job` while `waitingInput`); add an optional `task` to `JobDto`.

**F-22 (minor). `JobListFilter.ownerId` defaults to all owners.**
Location: `ports/job-repository.ts:3-9`.
Why: brief 12: use cases filter by identity. A use case that forgets the field silently lists every
user's jobs.
Fix: `owner: { id: UserId } | "all"` as a required field.

**F-23 (minor). `VfsProvider` errors for a non-local provider are not covered by the error code set.**
Location: `ports/vfs-provider.ts:24-31`.
Why: SFTP adds "connection lost" and "authentication failed"; today they collapse into `IO_ERROR`,
indistinguishable from disk errors in the UI.
Fix: decide whether `IO_ERROR` with `details.reason` is enough and write it into the port TSDoc, or
add `UNAVAILABLE` to the code set now while the set is small (domain plus contracts plus HTTP map).

**F-24 (minor). Test gaps.**
Locations and fixes:

- `fork-process-launcher.test.ts`: no test that the child does not inherit the parent's environment
  (decisions log). Spawn the echo fixture with a marker variable set in the parent and assert it is
  absent.
- `in-memory-settings-repositories.ts:18-22`: `update` does not validate the merged settings as the
  port promises (`user-settings-repository.ts:7-8`). Validate or relax the promise.
- `create-http-server.test.ts`: no scheme-mismatch test (F-15); no test that rejects identity on
  `/health` (F-12).

**F-25 (minor). Docker and CI files are untracked.**
Location: `Dockerfile`, `.github/workflows/ci.yml`, `turbo.json`, `.dockerignore` (git status).
Why: M0 acceptance requires CI and `docker build`; until committed, neither is part of the milestone.
Fix: commit them on `dev`.

**F-26 (minor). Workspace model diverges from brief 11.2.**
Location: `packages/web-core/src/model/workspace.ts:2,9-33`.
What: `activeTab` index instead of `activeTabId`, no `history`, `sort`, `viewMode`, `showHidden`,
`locked`; `location: null` for a roots overview the brief does not have; the header cites "brief 9"
(it is 11.2).
Fix: either align now (ids survive reordering and cross-panel moves, which M4 drag to tab needs) or
record the deviation in the decisions log.

**F-27 (minor, defect e). No platform action and no host to core RPC.**
Location: `packages/application/src/plugins.ts:33-39`, `contracts/src/plugins/rpc.ts:26-32`,
`packages/web-core/src/index.ts`.
Fix: while the drafts are open, add either a `platform` action (`openWithSystem` / `revealInOs` on a
`VfsPath`) or host to core RPC methods that end at the `Platform` port; add the `web-core` `Platform`
port from brief 11.1 and a contract for the core's `host` and capabilities.

### Nit

- **F-28.** `apps/server/src/main.ts:62-64` `isLoopback` misses `[::1]` and `::ffff:127.0.0.1`, so a
  loopback bind would log the "non-loopback" warning.
- **F-29.** `ports/vfs-provider.ts:50` "Fails with `NOT_A_DIRECTORY`-style errors for folders" is not
  a contract; pick a code (C14) and make `InMemoryVfs` follow it.
- **F-30.** `create-http-server.ts:28-36` maps every Fastify 4xx (413 body too large, 415) to 400
  `VALIDATION_ERROR`; keep 413 distinguishable for uploads (M3).
- **F-31.** `fork-process-launcher.ts:98-102`: on `win32` `kill` signals only the child, while the
  port promises "Signals the whole process group" (`process-launcher.ts:34-35`); document the gap in
  the adapter until a Windows launcher exists.
- **F-32.** `command-registry.ts:26-29` throws on duplicate ids; with plugin commands (external
  input) return a `Result` or reject at manifest validation.
- **F-33.** Plugin id validation is inconsistent (C10); reuse `PLUGIN_ID_PATTERN` and brand
  `PluginId` in the application types.
- **F-34.** Root id pattern duplicated (C12); export one regex from contracts and assert equality
  with the domain's in a test, as done for error codes.
- **F-35.** Config key section and unit mismatch for `writeFile` limit (C6); either move the key to
  `jobs` or the `InstanceConfig` field to `plans`.
- **F-36.** `plugin-sdk/src/version.ts:2` mentions `fdash.apiVersion`; the manifest field is `sdk`.
- **F-37.** `Entry.symlink` naming and "same root" semantics differ from brief 5.2 and 7.5 (C11);
  record in the decisions log or align.
- **F-38.** `biome.json:51` override for `apps/server/src/config/**`, which does not exist.
- **F-39.** `Dockerfile:37-38` `HEALTHCHECK` hard-codes port 8080 although `FDASH_PORT` is
  overridable; read `process.env.FDASH_PORT` in the inline script.
- **F-40.** `web-core` `Command` has `title` (a literal) instead of the brief's `titleKey`
  (brief 11.4); strings must go through i18next.

## Notes on what could not be verified

- `docker build` and the container health check were not run (no Docker allowed in this review);
  the `Dockerfile` was read only. M0 acceptance "`docker build` succeeds" is therefore unverified
  here, and the files are untracked (F-25).
- `pnpm test:e2e` and CI were not run. `pnpm check` was run and passed: `tsc -b`, Biome, ESLint,
  dependency-cruiser (no violations, 166 modules), Knip, Vitest (25 files, 425 tests, 2.4 s). The
  `MODULE_NOT_FOUND` stack trace in the output is the expected stderr of the "failing entry module"
  probe, not a failure.
- The violation fixture is implemented as a generated repository inside `rules.test.ts`, which proves
  every rule fails; whether the owner accepts this as "the violation fixture makes CI fail" (brief 16,
  M0) is a judgement call, since CI itself never goes red on it.
- `node:sqlite` behaviour beyond opening a connection and pragmas, the Node permission model flags
  beyond the probe, and Electron's Node build were not examined.
- `JobCoordinator`, `LocalVfsProvider`, the WebSocket transport and the plugin system do not exist
  yet; findings about them are about the ports and contracts that constrain them.

## Recheck (after fixes)

Date: 2026-12-19. Commits rechecked: `42f27ce`, `df5536a` (review fixes), `706b790` (plugin lifecycle
and controlled restart, owner decision), `95ba471` (UI test selector rules, owner decision). Inputs as
before, plus `docs/testing.md`, `docs/decisions-log.md` and OQ-3 in `docs/progress/open-questions.md`.
ADRs, `docs/architecture.md`, `STATUS.md`, `m0-plan.md` and `AGENTS.md` were not read.

`pnpm check` passes: `tsc -b`, Biome, ESLint, dependency-cruiser (no violations, 179 modules), Knip,
Vitest (29 files, 459 tests). The `MODULE_NOT_FOUND` stack trace is still the expected stderr of the
failing-entry probe. The ESLint selector rules were probed with `eslint --stdin` against existing
file names (nothing written to disk).

### Verdict

**Acceptable. The major findings are resolved, except F-01, which was correctly escalated.** F-02,
F-03, F-05 and F-06 are fixed in the contracts, ports and domain, and the fixes have tests. F-04 is
fixed at port level, with one gap that matters for shared hosts and live installation (N-01). Every
fixed item checked holds up in the code and has a behavioural test, except F-18 (TSDoc only) and one
bullet of F-24. The new plugin lifecycle and restart model is consistent across the brief,
application, contracts and adapter. It has four draft-level gaps (N-01 to N-04) to close before M5. The
selector rules are enforced as `docs/testing.md` claims for Playwright code, but component tests can
bypass the lint (N-05), and the `data-testid` registry check cannot see dynamic values (N-06).

| Status of rechecked findings             | Count | Findings                                                                                                         |
| ---------------------------------------- | ----- | ---------------------------------------------------------------------------------------------------------------- |
| Fixed                                    | 13    | F-02, F-03, F-06, F-11, F-12, F-13, F-15, F-17, F-20, F-22 (plus F-08, F-09 seen in passing); F-04 at port level |
| Fixed, with a small gap left             | 3     | F-05 (draft dedupe), F-14 (`node:sqlite` itself not guarded), F-24 (settings fake)                               |
| Partially fixed                          | 1     | F-18 (TSDoc only, no test, no filter)                                                                            |
| Escalated to the owner (accurately)      | 1     | F-01 (OQ-3)                                                                                                      |
| Deferred to a later milestone (accepted) | 7     | F-07, F-10, F-16, F-19, F-21, F-26, F-27                                                                         |

| New findings | Count |
| ------------ | ----- |
| Blocker      | 0     |
| Major        | 0     |
| Minor        | 6     |
| Nit          | 5     |

### Findings status

| Finding                            | Status                        | Evidence and remarks                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ---------------------------------- | ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F-01 (major, defect c)             | Escalated, accurate           | Unchanged: `apps/server/src/core/bootstrap.ts`, `register-route.ts:35-110`, `mappers.ts`. OQ-3 describes the problem correctly, its option A is the fix the review proposed, and it is correct that adding a package changes brief section 4, so the owner has to decide. Two additions would make it complete. First, under default B, scenario i (desktop restart) and the restart-specific mapping (`holdReason`, restart state DTO) also live in the HTTP transport. Second, the cost is no longer "3 routes": the route table already declares the M1 to M3 and restart routes (`routes.ts:220-229`), and every handler written under B adds to the move. Decide before M1 adds handlers. |
| F-02 (major, defect b, security)   | Fixed                         | `worker-protocol.ts:25-34`: provider union on `type`. `:99-105`: `stepStarted.partial` is a `VfsPathString`. `domain/src/partial-file.ts:15-22` `isPartialFileFor` accepts only `.fdash-partial-<jobId>-<digits>` of this job. Tests: `wire.test.ts` (an OS path is rejected as `partial`), `partial-file.test.ts` (another job, a non-numeric suffix, `fdash.db` and a root are all rejected). Not done: the "parent is the step's target directory" check, and the `WorkerPool` port (`worker-pool.ts:30,76`) does not state the deletion rule (N-10). The adapter check itself can only be tested in M3.                                                                                    |
| F-03 (major, defect b)             | Fixed                         | `vfs-provider.ts:22-33` (`mtimeMs`, `mode` on write, mode ignored without POSIX permissions), `:82-87` (`symlink`), `:103-104` (`dispose`). `root-registry.ts:20-34` (`sameDevice`, `renameAcrossRoots`, `dispose`). A symlink target comes from `stat` (`:61-65`) instead of a separate `readLink`, which is acceptable. `InMemoryVfs` implements all of it, and `in-memory-vfs.test.ts:127-174` covers mtime, mode, symlink support and `OUTSIDE_ROOT`, same-device and cross-root rename.                                                                                                                                                                                                   |
| F-04 (major, defect f)             | Fixed at port level, gap N-01 | `plugin-host-pool.ts:62-70` (`hostFor`, `stopAll`), `exited.pluginIds` (`:28-32`). `plugin-gateway.ts` TSDoc names the application coordinator. `rpc.ts:29-32` `PluginHostCallParamsSchema.pluginId`. The coordinator itself is M5. The pool can stop only a whole host (`PluginHostHandle.stop`), so the coordinator cannot disable or idle-stop one plugin of a shared host without knowing the hosting strategy (N-01).                                                                                                                                                                                                                                                                     |
| F-05 (major, defect g)             | Fixed, small gap              | `domain/src/path-key.ts:11-25`. `plan-validator.ts:41-42,65,72-81,99` use it for targets, removed paths and cycles. Property tests in `path-key.test.ts`, examples in `plan-validator.test.ts:128-157`, including a rename that only changes case. Gap: draft dedupe still compares exactly (`job-factory.ts:78-88`). On a case-insensitive root, a cut draft holding `a:/Foo` and `a:/foo` is not merged, and the paste then fails validation ("removed by an earlier operation") instead of moving the item once. Fixing it touches `domain`, so scenario g keeps a one-line domain defect. Fix: dedupe with `pathKey(path, caseSensitive)`, with the capabilities passed in.                |
| F-06 (major)                       | Fixed                         | `worker-protocol.ts:36-61`: `pluginTask` has no `roots`, and the TSDoc points to a supervisor read channel (M5). `wire.test.ts:161-172`. The test shows that a stray `roots` key is stripped, not rejected (N-09).                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| F-11 (minor, defect c)             | Fixed                         | `web-core/src/ports/core-client.ts:9-12`: no HTTP status. `http-core-client.ts` updated.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| F-12 (minor, defect a)             | Fixed                         | `route.ts:16-22` `identity?: "none"`, `routes.ts` health marks it, `register-route.ts:84-94` skips identification. `RouteInput.identity` is typed `undefined` for such routes. Test `create-http-server.test.ts:95-100` with a provider that rejects everything: `/me` 403, `/health` 200.                                                                                                                                                                                                                                                                                                                                                                                                     |
| F-13 (minor)                       | Fixed                         | `common.ts` `FileTimeSchema = z.int()` (negative allowed, fractional rejected), used in `entries.ts` and `jobs.ts` question mtimes. `Entry` TSDoc updated. Test with a pre-1970 time and a fractional time in `wire.test.ts`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| F-14 (minor)                       | Fixed, small gap              | `adapters-node/src/server.ts` is the server-only entry (`./server` export). Rule `single-writer` at `rules.ts:151`, with violation cases for `apps/worker` and `job-runtime` in `rules.test.ts` and an allowed case for `apps/server`. Gap: the rule only matches direct imports of `server.ts`. `job-runtime` or `apps/worker` may still import `node:sqlite` directly, and a future re-export from the `.` entry would not be caught. Fix: also forbid `node:sqlite` (and the state-file adapters' folder) from `apps/worker`, `apps/plugin-host` and `packages/job-runtime` with `reachable: true`.                                                                                         |
| F-15 (minor)                       | Fixed                         | `request-guard.ts:41-44` compares full origins when `publicUrl` is set, and only the host without it (reason documented). Test `create-http-server.test.ts:157`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| F-17 (minor)                       | Fixed                         | `biome.json:186` restricts `zod`, `react`, `react-dom` and `node:*` in `domain` and `application`. `biome.json:159` denies browser I/O globals in `ui-kit`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| F-18 (minor)                       | Partially fixed               | `domain/src/errors.ts` TSDoc now forbids OS paths and raw OS error text in `details` and documents `IO_ERROR` with `details.reason` for remote providers (which also settles F-23). There is no transport test and no filter, so a leak is caught only by review. Recheck in M1, when `LocalVfsProvider` starts producing OS errors: add the transport test from the original fix.                                                                                                                                                                                                                                                                                                             |
| F-20 (minor, defect a)             | Fixed                         | `identity-provider.ts:20-26` states that ids are opaque and filesystem-safe, with the external name in `displayName`. `FakeIdentityProvider` validates with `parseUserId` and rejects repeated headers (`fake-identity-provider.ts`). Test `create-http-server.test.ts:102`.                                                                                                                                                                                                                                                                                                                                                                                                                   |
| F-22 (minor)                       | Fixed                         | `job-repository.ts:3-8`: `owner: { id } \| "all"`, required.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| F-24 (minor)                       | Mostly fixed                  | Environment isolation: `fork-process-launcher.test.ts:82-93` (asserts `PATH` and `HOME` absent). Scheme mismatch and identity-free health are tested (above). Not fixed: `InMemoryUserSettingsRepository.update` still merges without validating (`in-memory-settings-repositories.ts:18-22`), although the port promises `VALIDATION_ERROR` (`user-settings-repository.ts:7-8`).                                                                                                                                                                                                                                                                                                              |
| F-27 (minor, defect e)             | Deferred to M5                | Unchanged (`plugins.ts` `PluginAction` has no platform action; `rpc.ts` has no host to core methods). Acceptable while the plugin contracts are drafts; must be settled when they are frozen.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| F-07, F-10, F-16, F-19, F-21, F-26 | Deferred                      | Unchanged, as stated. Each deferral is to the milestone that first uses the contract, so the cost of change does not grow before then. Not verified here where the deferrals are recorded (STATUS and the plan were out of scope).                                                                                                                                                                                                                                                                                                                                                                                                                                                             |

### Change scenarios after the fixes

**a. `ProxyHeaderIdentityProvider` and multiple users. Clean.** Touches: a new adapter in
`adapters-node/src/identity/`, additive `identity.*` config keys in `contracts/src/config.ts`, and
`apps/server/src/main.ts`. Identity is asynchronous and gets every header value (F-08, F-09), health
needs no identity (F-12), and the id mapping is a port promise (F-20). Not a defect but new feature
work: restart and plugin installation are global admin actions, and there is no authorization concept
for them yet (backlog per brief 12).

**b. SFTP `VfsProvider`. Clean.** Touches: a new `SftpVfsProvider` (new package or `adapters-node`),
a provider factory in `adapters-node` used by `job-runtime`, an additive member of
`WorkerRootProviderSchema` (`worker-protocol.ts:25-27`), an additive union in `RootConfigSchema`, and
`main.ts`. `VfsProvider` and `RootRegistry` already have the M3 primitives and `dispose` (F-03), partial
files are VfsPaths deleted through the provider (F-02), plugin tasks never see provider details
(F-06), and remote failures use `IO_ERROR` with `details.reason` (`errors.ts`). Open for M3 only:
F-07 (resume list size).

**c. Electron with `IpcCoreClient`. Defect (unchanged), pending OQ-3.** Touches: a new
`apps/desktop`, plus either an app-to-app import of `apps/server/src/core/bootstrap.ts` or a
duplicate of validation, identity resolution, DTO mapping and response validation
(`register-route.ts`, `mappers.ts`). F-11 is fixed, so `CoreClient` itself is transport-neutral. The
defect disappears with OQ-3 option A.

**d. SQLite replaced by PostgreSQL. Clean.** Touches: a new `adapters-postgres` package, an
additive `database.url` key, and `main.ts`. F-14 now keeps workers away from `SqliteDatabase` through
the `./server` entry.

**e. Desktop-only plugin command. Achievable with additive changes, provided F-27 is settled in
M5.** Touches: the manifest `when` clause, a `web-core` `Platform` port and when-clause keys (M5), an
additive host and capabilities contract, and a desktop `Platform` adapter. Unchanged from the first
review.

**f. One shared plugin host. Almost clean. One small defect (N-01).** Touches: a new
`SharedPluginHostPool` adapter and `main.ts`. Routing (`rpc.ts:29-32`), crash attribution
(`exited.pluginIds`) and policy placement (the coordinator in application) are right. Disable and idle
shutdown of one plugin can only call `PluginHostHandle.stop()`, which stops every plugin in a shared
host. Alternatively they call the `deactivate` RPC, which leaves a per-plugin process running, against
brief 8.4 "Disable: ... stop the host". Either way the coordinator must know the hosting strategy, so
the swap would change application code. A listener passed to every `hostFor` call is also ambiguous
for a shared host (which listener gets its `exited`). The per-process permission trade-off still has
to be surfaced, as noted before.

**g. Windows paths and permissions. Adapter-only, except the draft dedupe left over from F-05.**
Touches: `LocalVfsProvider` and capability probing (M1), a Windows `ProcessLauncher` (job objects or
`taskkill /T`, F-31), `WorkerPool.cleanupOrphans`, and `domain/src/job-factory.ts:78-88` (one-line
fix, see F-05 above).

**h. Live plugin installation added later. Defect (N-02, with N-01).** Intended touch: a
`LivePluginPackageManager` adapter answering `now` (`plugin-package-manager.ts:5`, `:51`, `:54-57`),
`main.ts`, nothing else. What goes wrong with the current ports:

1. The effect is known only after the change has happened. `commit` and `stageRemove` act, then
   return the effect. A live upgrade or removal swaps or deletes the code while the old host may be
   running and plugin tasks of that plugin may be executing. Stopping them is the coordinator's and
   job coordinator's job (brief 8.4 "Disable: cancel running tasks ..., stop the host"), and the use
   case cannot do it beforehand because it does not know the answer yet.
2. Stopping one plugin's host needs the per-plugin release from N-01.
3. `PluginRegistry` (`plugin-registry.ts:10-13`) does not promise that `list()` reflects a `now`
   change at once. A registry adapter that caches the startup state would make the fix span two
   adapters, or need a reload call from the use case.
4. The port claims that "use cases, contracts and the UI already handle both answers"
   (`plugin-package-manager.ts:21-24`), but the use cases do not exist yet. The `now` path will be
   dead code in v1 unless M5 tests it with a fake live adapter.

Contracts and UI are ready: `PluginChangeResponseSchema.effective` (`plugin-dto.ts:56-59`), `pending`
optional, notices shown only when changes are pending. With N-01 and N-02 fixed in the drafts, h
becomes adapter-only.

**i. Desktop shell restarting the application its own way. Clean at port level. Composition is
blocked by F-01, as in c.** Touches: a desktop implementation of `ApplicationLifecycle`
(`application-lifecycle.ts:6-18`), for example relaunching the core utility process, and the desktop
composition root. The restart policy is pure application logic (`restart.ts`), exit code 75 is
confined to `ProcessExitLifecycle` (`process-exit-lifecycle.ts:7`), and the client reload relies on
`startId`, not on HTTP. The core bootstrap (and the future restart coordinator wiring) sits in
`apps/server`, which a desktop app cannot import (F-01, OQ-3). `startId` is a `readonly` property,
fine as long as a desktop in-process restart builds a new lifecycle object; document that it never
changes within one instance. M5 must add restart and event subscription to `CoreClient` in a
transport-neutral way (the overlay and the reconnection are not HTTP concepts).

| Scenario | First review              | Recheck                                          |
| -------- | ------------------------- | ------------------------------------------------ |
| a        | Almost clean (F-12, F-20) | Clean                                            |
| b        | Defect (F-02, F-03, F-06) | Clean                                            |
| c        | Defect (F-01, F-11)       | Defect (F-01 only, escalated as OQ-3)            |
| d        | Clean                     | Clean                                            |
| e        | Additive, F-27            | Unchanged (F-27 deferred to M5)                  |
| f        | Defect (F-04)             | Almost clean: N-01                               |
| g        | Defect (F-05)             | Adapter-only except draft dedupe (F-05 gap)      |
| h        | (new)                     | Defect: N-02 (and N-01)                          |
| i        | (new)                     | Clean at port level; composition blocked by F-01 |

### Plugin lifecycle and restart consistency

Consistent:

- Brief 8.4 and the application model agree. `restart.ts:9-63` covers `now` (straight to
  `restarting`), `afterJobs` (scheduled, or immediate when nothing runs), escalation from scheduled to
  now, cancel only while scheduled, `CONFLICT` once restarting, and `holdsNewJobs` in every non-idle
  state. Property test: "never leaves restarting" (`restart.test.ts:60`).
- The domain allows `running`, `waitingInput` and `cancelling` to become `interrupted`
  (`job-state-machine.ts:14-16`), so "Restart now" maps onto existing transitions. `interrupted`
  becomes `queued` again on resume, with the attempt incremented.
- Brief 9 and the contracts agree: `GET`, `POST` and `DELETE /system/restart` (`routes.ts:220-229`;
  `POST` and `DELETE` are mutating, so CSRF applies), `RestartStateSchema` with `pendingChanges`,
  `runningJobs` and `startId` (`system.ts:13-20`), `holdReason: "restart"` on queued jobs with no new
  domain status (`jobs.ts:69-70`, decisions log), the WS `system.restart { state }` event (`ws.ts:21`)
  matching the application `CoreEvent` (`events.ts:28`), and `ListPluginsResponseSchema.restartRequired`
  with `PluginPendingChangeSchema` (install or upgrade carry a version, remove does not), which mirrors
  `PluginPendingChange` (`plugins.ts:8-12`) and the brief 11.11 labels.
- `ApplicationLifecycle` matches brief 6.1 (`restart(): Promise<void>; startId`). `ProcessExitLifecycle`
  runs the shutdown hook, exits once with 75 even if shutdown fails, and is tested
  (`adapters.test.ts:104-119`). `docker-compose.example.yml` and `README.md:16-18` carry
  `restart: unless-stopped` with the reason. The Dockerfile runs `node` as PID 1, so exit 75 ends the
  container and the policy restarts it.
- `PluginPackageManager` matches the staging steps of brief 8.4: stage with validation, SDK range,
  built-in id rejection and permissions, then commit, remove with `deleteData`, cancel, and
  `applyPending` at startup that never stops the server. `PluginDescriptor.pendingError` and
  `PluginSchema.pendingError` carry failures of the last start.

Gaps (all in M5 drafts, cheap now): N-02 (effect known too late for live changes), N-03 (no
confirmation step in the HTTP API), N-04 (interrupted plugin tasks across upgrade or removal), N-08
(the restart state contract is looser than the model), N-11 (what counts as a running job).
`ProcessExitLifecycle` is not yet wired in `apps/server/src/main.ts`. That is expected until the
restart routes get handlers, but `startId` already needs a source when they do.

### UI test selector rules

Enforced as claimed:

- `eslint.config.mjs:54-64`: for every file under `e2e/`, `playwright/no-raw-locators`,
  `no-nth-methods` (also `first` and `last`) and `no-restricted-locators` (`getByText`, `getByTitle`,
  `getByPlaceholder`, `getByAltText`). `:65-78`: specs may not call `getBy*`, `locator`,
  `frameLocator` or `$`-style selectors. Probed with `eslint --stdin`: `page.getByText`,
  `page.locator(".root-list > li").nth(1)`, `css=` and `xpath=` locators and `getByTestId` in a spec are
  all reported. ESLint runs in `pnpm check` (`package.json` `lint`).
- Page objects `e2e/pages/fdash-app.ts` and `roots-overview.ts` use only `getByRole` with accessible
  names. `e2e/roots.spec.ts` uses only page objects. `RootList` got `role="status"` for the empty state
  instead of a `data-testid` (rule 6 applied). `ui-kit.test.tsx` queries only by role.
- `tooling/architecture/src/testids.test.ts` fails when a value used in code is not documented as
  `in use`, when an `in use` value is missing in code, or when a name is not kebab-case.
  `docs/testing.md` lists the page objects and the registry (all values `planned`, none in use).

Gaps: N-05 (component test lint bypasses, Playwright `hasText`), N-06 (dynamic `data-testid` values
invisible to the registry check), N-07 (English not pinned in the test configuration).

### New findings

**N-01 (minor, defect f and h). `PluginHostPool` cannot release one plugin.**
Location: `packages/application/src/ports/plugin-host-pool.ts:35-47,62-70`.
What: the only stop operations are `PluginHostHandle.stop()` (the whole host) and `stopAll()`.
Disable, idle shutdown and live upgrade of one plugin either stop every plugin in a shared host or
leave a per-plugin process running. A listener per `hostFor` call is ambiguous for a shared host.
Fix: add `release(pluginId): Promise<void>`. A per-plugin adapter stops the process; a shared adapter
calls `deactivate` and exits when no plugin is left. Move the listener to the pool (one
`PluginHostEvent` stream with `pluginIds`). Document the call in the coordinator's disable and idle
paths.

**N-02 (minor, defect h). Live plugin changes cannot be quiesced first.**
Location: `packages/application/src/ports/plugin-package-manager.ts:5,51,54-57`,
`plugin-registry.ts:10-13`.
What: the effect (`now` or `afterRestart`) is reported only after the change has been made, so a use
case cannot cancel the plugin's tasks or release its host before a live adapter swaps or deletes the
code. `PluginRegistry` makes no freshness promise.
Fix: expose the effect up front (`readonly effect: PluginChangeEffect` on the port, or return it from
`stageInstall` and from a `prepareRemove`). Document the use case sequence for `now`: quiesce through
the coordinator (cancel tasks, `release`), commit, emit `plugins.changed`. State that
`PluginRegistry.list()` reflects committed `now` changes immediately. In M5, test the use cases with a
fake live package manager, so the `now` branch is not dead code.

**N-03 (minor). Install confirmation has no HTTP shape.**
Location: brief 9 (`POST /plugins` multipart), `packages/contracts/src/plugins/plugin-dto.ts:56-59`,
port `stageInstall` and `commit(token)`.
What: the port and brief 8.4 have two steps (stage, show permissions, confirm), but the API has one
call, and `PluginChangeResponseSchema` has no "awaiting confirmation" answer with the token and
requested permissions. Staged tokens have no expiry or cleanup rule.
Fix (brief change, owner approval): `POST /plugins` answers `{ token, pluginId, version, permissions }`;
`POST /plugins/staged/:token` confirms and `DELETE` discards. Staged packages expire like plans (an
expired token answers `PLAN_EXPIRED`, or a new code).

**N-04 (minor). Interrupted plugin tasks across a plugin upgrade or removal.**
Location: brief 8.4 ("Restart now": jobs become interrupted and resumable),
`domain/src/job.ts` `JobTask`, `worker-protocol.ts:55-60`.
What: a plugin task interrupted by "Restart now" is promised to be resumable, but the same restart may
remove the plugin or replace its version. `JobTask` has no plugin version, so a resume would silently
run new code on old input, or fail in an undefined way.
Fix: add `pluginVersion` to `JobTask` and to the worker `pluginTask` payload. At startup, after
`applyPending`, mark interrupted tasks of removed or upgraded plugins as not resumable (resume answers
a typed error; discard still works), or restart them from scratch on the new version. Record the
rule in brief 8.4 (owner).

**N-05 (minor). Component test lint can be bypassed.**
Location: `eslint.config.mjs:79-91` (and `:54-64` for `hasText`).
What: the `no-restricted-syntax` selector matches only member calls. Probed with `eslint --stdin`
on `packages/ui-kit/src/ui-kit.test.tsx`: `const { getByText, container } = render(...)` followed by
`getByText(...)`, `container.firstElementChild?.children[0]` and `.parentElement` are not reported.
In page objects, `getByRole("list").filter({ hasText: "media" })` passes, although it selects by
visible text that is not an accessible name.
Fix: add `CallExpression[callee.name=/^(get|getAll|query|queryAll|find|findAll)By(Text|Title|PlaceholderText|AltText|DisplayValue)$/]`
and `MemberExpression[property.name=/^(children|childNodes|firstChild|firstElementChild|lastChild|lastElementChild|parentElement|parentNode|nextSibling|nextElementSibling|previousSibling|previousElementSibling)$/]`
for `**/*.test.tsx`, and `Property[key.name=/^(hasText|hasNotText)$/]` for `e2e/**`. Add these
cases to an ESLint rule test, so the enforcement itself is tested like the dependency rules are.

**N-06 (minor). The `data-testid` registry check misses dynamic values.**
Location: `tooling/architecture/src/testids.test.ts:13`.
What: the scan matches only string literals (`data-testid="x"`, `data-testid={"x"}`,
`getByTestId("x")`). ``data-testid={`file-panel-${side}`}``, a variable, or an object spread
`{ "data-testid": id }` is invisible, so `file-panel-left` and `file-panel-right` (M2) could be used
undocumented, or documented as `in use` while the check reports them missing.
Fix: forbid non-literal `data-testid` values with a lint rule
(`JSXAttribute[name.name="data-testid"] > JSXExpressionContainer > :not(Literal)` and the property
form), so every value is a literal the test can see. Choose the panel id with a conditional between
two literals.

**N-07 (nit). English is not pinned in tests.**
Location: `playwright.config.ts` (no `locale`), no i18n setup for Vitest component tests.
Fix: `use: { locale: "en-US" }` in Playwright, and initialise i18next with `lng: "en"` in the test
setup once i18n exists. v1 ships English only, so there is no impact today.

**N-08 (nit). `RestartStateSchema` is looser than the model.**
Location: `packages/contracts/src/system.ts:13-20`.
What: `{ status: "idle", mode: "afterJobs" }` and `{ status: "scheduled", mode: "now" }` validate.
The application `RestartState` forbids both.
Fix: a discriminated union on `status` (`idle`; `scheduled` with `mode: "afterJobs"` and
`requestedAt`; `restarting` with `mode` and `requestedAt`), plus the common fields.

**N-09 (nit). `pluginTask` jobs strip `roots` instead of rejecting it.**
Location: `worker-protocol.ts:55-60`, test `wire.test.ts:161-172`.
What: a supervisor bug that sends the unparsed object would still leak root locations over IPC.
Validation fails quietly instead of loudly (principle 10).
Fix: `z.strictObject` for the `pluginTask` variant, with a test that `roots` is rejected.

**N-10 (nit). `WorkerPool` does not state the partial deletion rule.**
Location: `packages/application/src/ports/worker-pool.ts:30,76`.
Fix: "deletes an announced partial only when `isPartialFileFor(path, job.id)` holds and its parent
is the parent of the step's target; anything else is `protocolError`". This is the part of the
F-02 fix that is still open. Check it in the M3 review against the real adapter.

**N-11 (nit). "Running jobs" is undefined for a scheduled restart.**
Location: `packages/application/src/restart.ts:33,60`.
What: brief 5.4 treats `running`, `cancelling` and `waitingInput` as active. A job waiting for a
conflict answer keeps an "after jobs finish" restart waiting indefinitely, which the UI should
explain.
Fix: define the count in the TSDoc (the three active statuses). In M5, show the waiting reason in the
jobs drawer.

## Fixes after the recheck (implementer)

| Item                | Fix                                                                                                                                                                                    |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F-05 leftover       | Draft dedupe uses `pathKey` with each root's case sensitivity (`job-factory.ts`), test for `mac:/Foo` and `mac:/foo`                                                                   |
| F-14 leftover       | New dependency-cruiser rule `single-writer-sqlite`: only `adapters-node` and `apps/server` may import `node:sqlite`; violation and positive tests                                      |
| F-18                | `toApiError` drops `os*` keys and redacts configured OS root paths in messages and details (longest first); transport tests                                                            |
| F-24                | `UserSettingsRepository` promise aligned: patches are validated at the boundary, stored files when read                                                                                |
| F-02 leftover, N-10 | `WorkerPool` TSDoc states the deletion rule (`isPartialFileFor` plus the step target's directory, otherwise `protocolError`)                                                           |
| N-01                | `PluginHostPool` thinks in plugins: `onEvent`, `activate`, `call`, `release(pluginId)`, `stopAll`; `PluginHostHandle` removed; brief 6.1 and ADR-0011 updated                          |
| N-02                | `PluginPackageManager.changeEffect` is known before any change; the port documents the use-case order (release the host before a live swap); `commit` and `stageRemove` return nothing |
| N-03, N-04          | Need a brief change: open questions OQ-4 and OQ-5                                                                                                                                      |
| N-05                | Lint: text queries also when destructured, DOM walking (`container`, `children`, `parentElement`, ...) in component tests, `hasText` in page objects and specs, `filter` in specs      |
| N-06                | Lint: `data-testid` values and `getByTestId` arguments must be string literals                                                                                                         |
| N-07                | Playwright `locale: "en-US"`                                                                                                                                                           |
| N-08                | `RestartStateSchema` is a discriminated union matching the application model, with negative tests                                                                                      |
| N-09                | `pluginTask` worker job is strict; a stray `roots` field is rejected (test)                                                                                                            |
| N-11                | "Running jobs" defined for the restart model: jobs with a worker process (`running`, `cancelling`, `waitingInput`)                                                                     |
| OQ-3                | Extended with the desktop restart path and the current handler count                                                                                                                   |

Scenario verdicts after these fixes: f (shared plugin host) and h (live plugin installation) are now
adapter-only at the port level; c and i still depend on OQ-3; the rest are unchanged.
