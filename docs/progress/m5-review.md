# M5 review: plugins

Independent review of `git diff m4-done..0d07e21` (234 commits, 1544 files) against `docs/brief.md`
(sections 8, 9, 12, 15 and 16), `AGENTS.md`, `docs/progress/m5-plan.md` (acceptance criteria, items
1 to 25) and `docs/progress/review-checklist.md`. Read: the plugin domain, application (manager,
host coordinator, crash policy, plugin use cases, restart), contracts (manifest, frame protocol,
generated runtime interface), adapters-node (package manager, zip extraction, pending area, host
pool, process launcher, asset reader, URL signer), job-runtime (task runner, plan sandboxes, task
HTTP), apps/server (wiring, plugin routes), apps/plugin-host (JavaScript and Wasm loading),
plugin-sdk, web-core and apps/web (frame host, frame channel, viewers, plugins page), the built-in
plugins, the e2e specs and the docs (`docs/plugins.md`, `docs/architecture.md`, ADR-0013 on).
Date: 2026-12-22.

**Verdict of the first pass: not clean** (0 blocker, 5 major, 13 minor, 9 nit). M5 cannot be
tagged `m5-done` until the majors are fixed or the owner moves the missing scope (M5-2, M5-3) out
of M5 explicitly. Every finding below was checked against the code at `0d07e21`; each says how.
Findings that could not be confirmed are left out.

## What was run

| Command                                                                                                                                                                                                                                                                                                                                                                                                                      | Result                                                                                                                                                                                                                 |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `flock .test-tmp/heavy.lock pnpm check`                                                                                                                                                                                                                                                                                                                                                                                      | exit 0 in 165.1 s: typecheck, Biome (29 warnings, 5 infos), dependency-cruiser ("no dependency violations found", 1406 modules), Knip, ESLint, Vitest 401 files and 3185 tests passed, perf 4 files and 9 tests passed |
| `flock .test-tmp/heavy.lock pnpm test:process`                                                                                                                                                                                                                                                                                                                                                                               | exit 0, 12 files and 92 tests passed (53 s); repeated 10 times in a row for checklist item 13, see "Process tests 10 times"                                                                                            |
| `FDASH_E2E_PORT=18084 flock .test-tmp/heavy.lock pnpm exec playwright test` with the plugin specs: `desktop-plugins`, `mobile-plugins`, `plugin-admin`, `desktop-viewers`, `mobile-viewers`, `desktop-archives`, `mobile-archives`, `desktop-folder-download`, `mobile-folder-download`, `desktop-file-types`, `mobile-file-types`, `desktop-image-viewer`, `mobile-image-viewer`, `desktop-pdf-viewer`, `mobile-pdf-viewer` | exit 0, 40 passed in 2.0 min (desktop-chromium and android-chromium)                                                                                                                                                   |
| Scratch probes (not committed) against the built `packages/application/dist` and `packages/job-runtime/dist`                                                                                                                                                                                                                                                                                                                 | used to confirm M5-4 and M5-9 and to check `networkAllows` against tricky URLs                                                                                                                                         |

The heap out-of-memory and `MODULE_NOT_FOUND` stacks in the logs come from isolation tests that
expect them.

### Process tests 10 times

`pnpm test:process` (the whole process project, 12 files: the seven `apps/server/src/plugins/*.process.test.ts`,
`job-isolation`, `apps/worker/src/main`, `fork-plugin-host-pool`, `fork-process-launcher` and
`fork-worker-pool`) ran 10 times in a row under the
lock: every run exit 0 with 12 files and 92 tests passed.

## Acceptance criteria (brief 16, M5)

| Criterion                                                                                      | State  | Evidence                                                                                                                                                                                                                                                                                              |
| ---------------------------------------------------------------------------------------------- | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A plugin is installed from a package and removed without rebuilding, with a controlled restart | met    | `e2e/plugin-admin.spec.ts` (install, restart now, remove, restart) passed on both projects; `FsPluginPackageManager`, `pending-area.ts`                                                                                                                                                               |
| Disabling and enabling work without a restart                                                  | met    | routes `POST /plugins/:id/enable` and `/disable`; UI through `PluginsPage.setEnabled` in `desktop-file-types`, `desktop-folder-download`, `mobile-folder-download` (all passed); see M5-6 for what a disable does not stop                                                                            |
| Killing a plugin host does not affect the UI or running jobs                                   | met    | `apps/server/src/plugins/plugin-isolation.process.test.ts` passed                                                                                                                                                                                                                                     |
| The movie-organizer contract test passes                                                       | met    | `apps/server/src/plugins/plugin-movie-organizer.process.test.ts` passed; step 5 of brief 8.11 (the user deselects wrong matches) is not possible, see M5-2                                                                                                                                            |
| The fake archive plugin passes all four actions without core changes                           | partly | `plugin-mounts.process.test.ts` with `test-support/archive-plugin-fixture.ts` covers browse, copy out and unpack; the fixture has no `pack` operation (M5-10). Pack is covered by the real `archive-zip` plugin (`desktop-archives`, `mobile-archives` e2e, `plugins/archive-zip/src/server.test.ts`) |
| A viewer page in an iframe receives the theme and a file and forwards Escape                   | partly | file and Escape: `e2e/desktop-viewers.spec.ts` "F3 shows a text file ... Escape in the page closes it" (passed); theme: only unit tests (`packages/plugin-sdk/src/frame-page.test.ts`, `use-frame-host.ts`), no end-to-end check that the page got the values (M5-11)                                 |

## Plan items

| #   | Item                                     | State                      | Evidence and gaps                                                                                                                                                                                   |
| --- | ---------------------------------------- | -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Manifest schema                          | done                       | `packages/contracts/src/plugins/manifest*.ts`, `check-manifest.ts`; JSON Schema test in `pnpm check`; `pluginFile()` refuses a leading `/`, `..` and backslash; SVG icon allow-list (`svg-icon.ts`) |
| 2   | Plugin domain model                      | done                       | unit and property tests in `packages/domain`                                                                                                                                                        |
| 3   | Plugin manager                           | done                       | `plugin-manager.ts`; `state.json` versioned (`defineVersionedFormat`) with revision; deny-all probes in `use-cases/access.test.ts`                                                                  |
| 4   | Plugin host lifecycle                    | done, with defects         | backoff, window, 5 s timeout, 5 min idle match brief 8.10 (`crash-policy.ts`, `contracts/src/config.ts:45`); M5-4, M5-9                                                                             |
| 5   | Plugin routes and `plugins.changed`      | done                       | `contracts/src/http/plugin-routes.ts`, all mutating routes `mutating: true` (idempotency applied by core-api)                                                                                       |
| 6   | WIT, generators, staleness check         | done (plan says "planned") | `packages/contracts/wit`, `tooling/wit-codegen` with `emit.test.ts` and `staleness.test.ts`, `pnpm gen:plugin-runtime`; M5-13                                                                       |
| 7   | Plugin tasks as jobs                     | done                       | `plugin-task-runner.ts`, `task-http.ts` (allowlist, `redirect: "manual"`, no credentials); the SDK has `t.http` (`plugin-sdk/src/task-http.ts`) although the plan says it does not                  |
| 8   | Plugin sandbox process                   | done, test gap             | `--permission` read-only, no network, `env: {}`; "cannot reach the network" is asserted only on the spawn arguments (M5-12)                                                                         |
| 9   | OQ-5 `pluginVersion`                     | done                       | recovery tests in application                                                                                                                                                                       |
| 10  | Plan preview, forms, columns, `when`     | partly                     | preview with Run or Cancel, reports, command invocation, `when` clauses done; checkboxes per operation, forms and columns missing (M5-2)                                                            |
| 11  | KV store, plugin settings routes         | partly                     | `SqlitePluginKvStore` and settings read done; `GET/PATCH /plugins/:id/settings` and write-only secrets missing (M5-3)                                                                               |
| 12  | Install and upgrade with staging         | done                       | zip extraction limits (10,000 entries, 256 MiB declared total, 64 MiB upload, CRC and size verified, no links, no `..`); M5-14, M5-23, M5-24, M5-25                                                 |
| 13  | Controlled restart                       | done                       | `RestartCoordinator` (`now`, `afterJobs`, cancel, exit code 75); e2e covers "Restart now" only                                                                                                      |
| 14  | Plugins page                             | done                       | `plugin-admin.spec.ts` on both projects                                                                                                                                                             |
| 15  | Plugin pages in sandboxed iframes        | done, with defects         | `viewer-frame.tsx` (`sandbox="allow-scripts"`, `referrerpolicy="no-referrer"`), CSP in `plugin-page-headers.ts`; M5-7, M5-8, M5-26                                                                  |
| 16  | Capability URLs, viewers, inline PDF     | done                       | `hmac-url-signer.ts` (HMAC-SHA256, per-process key, constant-time compare, bound to path, user and plugin, 3600 s checked server-side), access rechecked at use; `pdf-viewer` e2e                   |
| 17  | File types and icons                     | done                       | `resolveFileType`, `plugins/file-types`, `file-types` e2e                                                                                                                                           |
| 18  | VFS providers with mounted roots         | done                       | `plugin-mounts.process.test.ts`, archives e2e                                                                                                                                                       |
| 19  | Plugin operations                        | done                       | outputs through `stepStarted` partials (C-70); docs still say `outputDone` (M5-15)                                                                                                                  |
| 20  | Contract tests                           | partly                     | movie organizer and built-ins done; fake archive lacks pack (M5-10)                                                                                                                                 |
| 21  | P-13 `writeFile` content out of messages | done                       | sizes and digests in DTOs, bytes on binary streams                                                                                                                                                  |
| 21a | Jobs that wait for Start                 | done                       | archives e2e "Unpack waits on the jobs bar" on both projects                                                                                                                                        |
| 22  | Published SDK, template, guide           | done                       | `plugin-template.process.test.ts` passed; `plugin-guide.test.ts`                                                                                                                                    |
| 23  | Built-in plugins                         | done                       | checksum, text viewer, image viewer, file types, PDF viewer, zip; e2e passed                                                                                                                        |
| 24  | Wasm component loader                    | done                       | `apps/plugin-host/src/main.ts` loads and transpiles inside the sandboxed process, WASI imports refused; `tooling/wasm-test-plugin` in the isolation and task process tests                          |
| 25  | Review, fixes, tag, preview              | in progress                | this file                                                                                                                                                                                           |

## Findings

### Major

**M5-1 (major): a plugin host gets unscoped network access as soon as its manifest lists any host.**

- Where: `packages/application/src/plugins/plugin-manager.ts:216` (`network:
  manifest.permissions.network.length > 0`), `packages/adapters-node/src/plugins/fork-plugin-host-pool.ts:75`
  (`allowNetwork: spec.network`), `packages/adapters-node/src/process/fork-process-launcher.ts:51`
  (plain `--allow-net`); `fork-plugin-host-pool.process.test.ts:188-189` asserts it.
- What is wrong: Node's `--allow-net` is not scoped to hosts, so command handlers, column code and
  VFS providers of a plugin that lists `api.themoviedb.org` can `fetch` or `net.connect` anything
  reachable from the server: the reverse proxy, Authelia, other internal services, cloud metadata.
  The allowlist is enforced only for tasks, whose HTTP the worker makes (`task-http.ts`, C-116), so
  the host no longer needs the network at all.
- Contradicts: brief 8.8 ("`t.http` only reaches allowlisted hosts", "network allowlists are
  enforced for server-side code"), `docs/plugins.md:62-63` ("no network") and the guide's HTTP
  section; only `docs/architecture.md:349` describes the actual behaviour, so the docs disagree.
- Verified: code trace of the three lines above and the process test that expects the flag.
- Fix: launch hosts with `allowNetwork: false` and drop `PluginHostSpec.network`; if a host ever
  needs HTTP, serve `http.fetch` to it through the core with the same `networkAllows` check. Update
  the process test (assert no `--allow-net`) and `architecture.md:349`.

Resolution: fixed in 85c03c7. `PluginHostSpec.network` is gone and hosts start with `allowNetwork:
false` (no `--allow-net`); tasks keep their allowlisted `t.http` through the worker. Test:
`apps/server/src/plugins/plugin-process-limits.process.test.ts` "keeps a plugin host off the network
although its manifest lists the host" (fails with `allowNetwork: true`: the fixture reached the
listener); `fork-plugin-host-pool.process.test.ts` no longer expects the flag.

**M5-2 (major): the plan preview has no per-operation checkboxes, plugin forms are refused and
plugin columns are never computed (m5-plan item 10, brief 16 M5 scope).**

- Where: `apps/web/src/ui/plugin-dialogs.tsx` (Run or Cancel only, no checkbox, no "before → after"
  per operation); `packages/application/src/use-cases/plugin-commands.ts:110-116` (`openForm`
  returns `UNSUPPORTED` "This fdash cannot show plugin forms yet"); no core code calls the
  plugin's column export (grep for `columns.` in application and apps/server finds none; STATUS
  C-116 and m5-plan item 20 say the "Year" column is shown by a command instead).
- Why it matters: brief 16 lists "plan preview" and "declarative contributions (commands with
  recommended keys, columns, forms, reports)" as M5 scope; brief 8.6 requires a checkbox per
  operation, and brief 8.11 step 5 (the user deselects wrong matches) cannot be done, so the
  movie-organizer scenario passes only without that step. `docs/plugins.md` lists `columns` as not
  offered, consistent with the code, but the milestone scope is not met.
- Verified: code reading and grep; the plan itself marks item 10 "partial".
- Fix: implement the three parts (checkbox per operation with a "submit with these operation ids"
  plan request, a JSON Schema subset form renderer in ui-kit with the follow-up handler call, a
  column use case with the `(path, mtime, size)` cache), or have the owner move them out of M5
  with a decisions-log line and a backlog entry in brief 16.
- Resolution: fixed 2026-12-22. Checkboxes: each operation of a plugin's plan has a checkbox in
  the preview; Run sends the unticked operation ids and the core validates the remaining plan again
  (commit 7153656, e2e "an operation unticked in the preview is left out of the job"). Forms
  (SDK 0.5, capability `forms`): `openForm` returns a pending form; the ui-kit `FormFields`
  renders the schema subset in a `Modal` (dialog on fine input, sheet on coarse); the core
  validates the answer against the schema (`POST /plugins/:id/forms/:formId`) and runs the
  command again with `formValues` (commit 8db9c36). Columns (capability `columns`): the
  `ComputePluginColumn` use case behind `POST /plugins/:id/columns/:columnId` calls the plugin's
  `columns.compute` for at most 200 entries and caches values by plugin version, path, size and
  modification time; the details list asks per column for 50-row blocks of the rows on screen,
  shows empty cells until they answer and never waits for them; the phone's two-line rows show no
  plugin columns (e2e "a plugin's column shows its values in the details list"). The movie
  organizer's "Year" column is still a command (outside this change).

**M5-3 (major): plugin settings cannot be edited; `GET/PATCH /plugins/:id/settings` and
write-only secrets are missing (m5-plan item 11, brief 8.2, 8.8, 9).**

- Where: `packages/contracts/src/http/plugin-routes.ts` has no settings route; the server only
  reads `/config/plugin-data/<id>/settings.json`.
- Why it matters: the manifest's `contributes.settings` (an API key, the movie organizer's
  `folderTemplate`) has no way to be set except by editing a file in the container; brief 8.8's
  "secrets are never sent back to the UI" has nothing to enforce yet.
- Verified: grep of the route table; the plan marks item 11 "partial".
- Fix: add the two routes (GET masks `secret` fields, PATCH validates against the manifest's
  settings schema, idempotent, `AccessPolicy` with a deny-all probe) and a settings form on the
  plugins page, or defer with the owner as in M5-2.
- Resolution: fixed 2026-12-22 (commit 8db9c36). `GET/PATCH /plugins/:id/settings`: PATCH is
  validated against the manifest's settings schema, carries a revision (If-Match, ADR-0019), is
  idempotent and access-checked with deny-all probes; `secret` fields are write-only (GET answers
  set or not set, never the value; never logged) and the plugin reads them through
  `settings.get`. The plugins page has a "Settings…" item per plugin with settings (e2e "a
  plugin's settings: a secret is write-only and the plugin reads them", desktop and android).

**M5-4 (major): one hang with several concurrent calls auto-disables the plugin at once.**

- Where: `packages/application/src/plugins/plugin-host-coordinator.ts:107-111`: every call that
  returns `reason: "timeout"` runs `#stop(kill)` and `#failure(...)`;
  `packages/adapters-node/src/plugins/plugin-host-process.ts:214` maps only calls still pending at
  exit to the exit reason.
- What is wrong: concurrent calls to a hung host (a listing that sends several `vfs.stat` or
  `vfs.listDir`) time out on their own timers before the kill is seen, so N hung calls record N
  failures; three disable the plugin. The backoff (1 s, 5 s, 30 s) and "3 within 10 minutes" of
  brief 8.10 are skipped.
- Verified: code trace, and a scratch probe with `FakePluginHostPool`: three concurrent
  `commands.invoke` that time out end with status `autoDisabled` after one hang.
- Fix: give each active slot a generation; count a timeout only when the call ran on the current
  generation (`this.#slots.get(pluginId) === slot`). Coordinator test: 3 concurrent timeouts give
  one failure and a 1 s backoff.

Resolution: fixed in 5ecefbd. A timeout counts only when the call ran on the plugin's current slot.
Test: `plugin-host-coordinator.test.ts` "counts concurrent calls that time out on one hung host as
one failure (M5-4)" (failed before: auto-disabled).

**M5-5 (major): the handshake check exists three times and has drifted: plugin tasks and
operation sandboxes accept a plugin built for an SDK line fdash does not implement.**

- Where: hosts use `incompatibility()` in `plugin-host-coordinator.ts:295-311` (missing
  capabilities and the SDK line); `packages/job-runtime/src/plugin-task/plugin-task-runner.ts:184`
  and `packages/job-runtime/src/plugin-sandbox/plan-sandboxes.ts:228` check only
  `missingCapabilities`. The task runner also builds `lifecycle.hello` by hand instead of
  `PluginHostProcess.handshake`.
- Why it matters: brief 8.5 requires the same handshake "at the start of every plugin task or
  operation sandbox"; a plugin refused by its host still runs code as a task or operation. One rule
  in three places is the scattering checklist item 15 asks about.
- Verified: code reading of the three call sites.
- Fix: move `incompatibility` into `contracts/src/plugins/handshake.ts` next to
  `missingCapabilities`, use it at all three sites, and have the task runner call `handshake()`;
  add a sandbox test with a wrong SDK line.

Resolution: fixed in f2ac4df. One `incompatibility(answer, offer)` in
`packages/application/src/plugins/plugin-compatibility.ts` (application, not contracts, because it
is a rule, not a wire format) is used by the coordinator, the task runner and `PlanSandboxes`
(`handshakeRefusal` in job-runtime); the task runner uses the shared `exchangeHello` of
adapters-node instead of a hand-built hello. Tests: `plan-sandboxes.test.ts` "refuses a plugin built
against an SDK line this fdash does not implement" and the same case in
`plugin-task-runner.test.ts`.

### Minor

**M5-6 (minor): auto-disable, a handshake failure and a manual disable stop different things.**

- Where: `apps/server/src/create-core.ts:138-145` passes `PluginManager` as the coordinator's
  `PluginDirectory`; `PluginManager.autoDisable` and `fail` (`plugin-manager.ts:269-284`) only
  change the status and publish `plugins.changed`. `DisablePlugin`
  (`packages/application/src/use-cases/plugins.ts:101-120`) alone cancels tasks, closes mounts and
  stops the host, and it cancels only `pluginTask` jobs (line 111): `plan` and `download` jobs
  running the plugin's operations or reading its mounts in a sandbox keep going.
- Why it matters: brief 8.4 "Disable: cancel running tasks of the plugin, stop the host, hide its
  contributions"; after an auto-disable the plugin's code keeps running in workers and mounts stay
  open with failing calls.
- Verified: code trace (no other caller of `closeMountsOf` or the cancel loop).
- Fix: one application function "after a plugin is disabled" used by `DisablePlugin` and by a
  `PluginDirectory` wrapper for `autoDisable` and `fail`; let it cancel active `plan` and
  `download` jobs whose operations or mount roots name the plugin (a helper next to
  `planPluginsLaunch`). Tests for both paths.

Resolution: fixed in d9833d9. `stopPluginWork`
(`packages/application/src/plugins/plugin-shutdown.ts`) cancels active task, plan and download jobs
that run the plugin's tasks or operations or read its mounts, closes its mounts and stops its host;
`DisablePlugin`, `RemovePlugin` (effect now) and a `PluginDirectory` wrapper for `autoDisable` and
`fail` use it. Tests: `plugin-shutdown.test.ts` (auto-disable, handshake refusal, backoff leaves
work running) and `plugins.test.ts` "disabling cancels plan and download jobs ... (M5-6)".

**M5-7 (minor): a plugin page keeps its full frame RPC after its frame navigates elsewhere.**

- Where: `apps/web/src/infrastructure/frame-channel.ts:13` accepts any message whose `event.source`
  is the frame's window, which stays the same object across navigations;
  `packages/web-core/src/plugins/frame-host.ts:84` answers every `ready` with a new `init`.
- Why it matters: a benign viewer with `permissions.fs: "read"` that renders a link from user
  content (a Markdown or HTML viewer) lets a clicked third-party page post `ready`, receive
  `init`, and call `file.url` or `listDirectory` for anything the owner can read; capability URLs
  carry `Access-Control-Allow-Origin: *`. Brief 8.8 accepts that a malicious plugin can navigate
  its own frame, not that a third party inherits a benign plugin's rights.
- Verified: code trace; `frame-host.test.ts` has no test for a second `ready`.
- Fix: ignore a second `ready` in `FrameHost`; in `useFrameHost`, close the connection on the
  frame's second `load` (or reload the page URL with a new host). A test for each.

Resolution: fixed in 6330aee. `FrameHost` takes nothing before `ready` and closes on a second
`ready` (answers of running calls are dropped); `connectFrame` closes on the frame's second `load`.
Tests: `frame-host.test.ts` (nothing before ready; a second ready closes; a running call's answer is
dropped) and the new `apps/web/src/infrastructure/frame-channel.test.ts` "closes when the frame
loads a second document (M5-7)" (failed on the old `connectFrame`). Reopened by the re-review; see
the resolution under "Reopened".

**M5-8 (minor): the frame call `invokeCommand` drops `args` and always answers `null`.**

- Where: `FRAME_RPC.invokeCommand` takes `{ commandId, args? }` with result `z.json()`
  (`packages/contracts/src/plugins/frame-protocol.ts`); `frame-host.ts:169` passes only
  `commandId`; `apps/web/src/features/viewers/frame-calls.ts:48-51` returns `{ ok: true, value:
  null }` before the command ran; `InvokePluginCommandRequestSchema` has no `args`.
- Why it matters: the contract promises what the app never does; a page cannot tell success from
  failure, and arguments vanish silently.
- Verified: code reading of the four places.
- Fix: remove `args` and make the result `z.null()` documented as fire and forget (simplest, the
  server has no `args`), or carry both end to end.

Resolution: fixed in 6330aee by the first option: `FRAME_RPC.invokeCommand` takes `{ commandId }`
only and answers `z.null()`, documented as fire and forget (contract, `docs/plugins.md`,
decisions-log). Test: `frame-host.test.ts` "runs the plugin's own command without arguments and
answers null".

**M5-9 (minor): stopping a plugin during its activation can orphan a later host.**

- Where: `plugin-host-coordinator.ts:194-203` (`settle` checks only `phase === "activating"`, not
  that the slot is still its own) and `stop()` at `:138-141`.
- What is wrong: after `stop()` (disable or remove with effect now) during an activation, a new
  call starts a second activation; when the first one then fails it deletes the second's slot and
  records a failure, and the second host stays running with no slot, so idle shutdown never stops
  it. A stop during a handshake also adds a failure right after `stop()` cleared the history.
- Verified: scratch probe with a deferred `activate`: after the sequence `pool.isRunning` was
  still true after `sweepIdle()`.
- Fix: compare slot identity in `settle` and release the host of a superseded activation; skip
  `#failure` for an activation stopped on purpose (a stop epoch per plugin). Coordinator test.

Resolution: fixed in 5ecefbd. An activation compares its slot identity; a superseded one counts
nothing and releases its host only when no newer slot exists. Tests:
`plugin-host-coordinator.test.ts` "leaves a later activation alone when an earlier one stopped
during it fails (M5-9)" and "releases the host of an activation stopped while it started, without
counting a failure" (both failed before).

**M5-10 (minor): the fake archive contract test has no pack action.**

- Where: `apps/server/src/test-support/archive-plugin-fixture.ts` declares only `unpack`
  (`output: "directory"`); `plugin-mounts.process.test.ts` covers browse, copy out and unpack.
- Why it matters: brief 16 asks the fake archive plugin to pass all four actions; an operation
  with `output: "file"` through a fake plugin is the path a third-party archive format would take.
- Verified: reading the fixture and the test names.
- Fix: add a `pack` operation (`output: "file"`) and command to the fixture and a process test
  that packs two files into a new archive that then opens as a mount.
- Resolution: fixed 2026-12-22 (commit 88c5525): the fixture has a `pack` command and operation
  (`output: "file"`); `plugin-mounts.process.test.ts` packs two files into a new archive and opens
  it as a mount.

**M5-11 (minor): no end-to-end check that a viewer page receives the theme.**

- Where: `e2e/desktop-viewers.spec.ts`, `e2e/mobile-viewers.spec.ts`; the theme is covered only by
  `packages/plugin-sdk/src/frame-page.test.ts` and component tests with a fake connection.
- Why it matters: it is half of an acceptance criterion; the real path (`connectFrame` reading
  computed `--fd-*` values, the SDK applying them in the sandboxed page, the update on a theme
  change) is untested in a browser.
- Verified: grep for `theme` in e2e and in the viewer tests.
- Fix: a page-object method that reads a `--fd-*` value inside the viewer frame, asserted after
  open and after switching the theme in Settings.
- Resolution: fixed 2026-12-22 (commit 88c5525): the viewers page object reads a `--fd-*` value
  inside the viewer frame; the desktop and mobile viewer specs assert it after opening and after a
  theme change in Settings while the viewer is open.

**M5-12 (minor): no process test proves that a sandbox cannot reach the network (m5-plan item 8).**

- Where: `plugin-task-runner.test.ts:154-175` asserts `allowNetwork: false` on the spawn
  arguments; `plugin-tasks.process.test.ts:192` proves only that writes fail.
- Fix: a fixture task that tries `fetch` and `net.connect` to a local listener started by the
  test, asserting both fail in a real sandbox.

Resolution: fixed in 85c03c7. Test: `plugin-process-limits.process.test.ts` "keeps a task's sandbox
off the network": a fixture task tries `fetch` and `net.connect` to a listener the test starts, and
both fail in a real sandbox.

**M5-13 (minor): progress documents are stale.**

- `docs/progress/m5-plan.md`: item 6 says "planned" (the generators, `staleness.test.ts` and
  `pnpm gen:plugin-runtime` exist); item 7 says "the SDK has no `t.http` helper yet"
  (`plugin-sdk/src/task-http.ts` exists); the L5 row says "next" while items 15 to 17 are done;
  five of six acceptance boxes are unticked although the evidence above exists.
- `docs/architecture.md:6-8` still has the heading "Current state (M2: read-only desktop UI)";
  line 637 gives the WIT package as `fdash:plugin@0.1.0`, the `.wit` files declare `@0.4.0`.
- `docs/progress/STATUS.md` "Carried over" still lists M1-17 (inline PDF) and G16/G21 for M5,
  done per m5-plan items 8, 16 and 19.
- Verified: reading the files and the referenced code.
- Fix: update the statuses and tick the criteria with evidence (as in the tables above).

Resolution: reopened by the re-review; see the resolution under "Reopened".

**M5-14 (minor): a crash during `applyPending` can leave a pending folder that is never shown or
cleaned.**

- Where: `packages/adapters-node/src/plugins/package/pending-area.ts`: the rename of `package`
  into place (`:110`, `:119`) happens before `rm(.pending/<id>)` (`:88`); on the next start a
  folder with neither `remove.json` nor `package/` is only logged as unreadable and kept, after an
  upgrade with `previous/`, a full copy of the old version.
- Verified: code trace.
- Fix: treat a pending folder with neither marker as finished and remove it, with a test.

Resolution: fixed in c3f5469. `applyPendingChanges` first removes pending folders with neither
`remove.json` nor `package/`. Test: `fs-plugin-package-manager.test.ts` "removes a pending folder
left without a package or removal marker at the next start".

**M5-15 (minor): `outputDone` is documented and in the worker protocol, but nothing sends it.**

- Where: `docs/architecture.md:477` ("each finalised with `outputDone`"), STATUS C-35 (not marked
  superseded by C-70), `packages/contracts/src/ipc/worker-protocol.ts:322` and the handler in
  `supervised-worker.ts:215`; no sender in `packages/job-runtime/src` or `apps/worker/src`.
- Fix: correct architecture.md, mark C-35 superseded by C-70, and remove the unused messages with
  a worker protocol bump (or mark them reserved).

Resolution: fixed in 9fec539 by marking the messages reserved (OQ-15, default B: kept, no worker
protocol bump): `worker-protocol.ts` and the `WorkerPool` port say so, the supervisor's protocol
error names them, `architecture.md` describes `stepStarted` partial files and STATUS C-35 points at
C-70. Docs and comments only; no test. Superseded by OQ-15 A (3de2859): both messages and their
supervisor case were removed with worker protocol 8; STATUS C-35 and C-70 say so since the M5-13
fix.

**M5-16 (minor): the network allowlist rule is implemented twice and the copies disagree.**

- Where: `packages/plugin-sdk/src/testing/network.ts` (a regex over the authority) and
  `packages/job-runtime/src/plugin-task/task-http.ts:15-26` (WHATWG `URL`). `https://host:0443/`
  is allowed by fdash (the URL parser normalises the port) and refused by the harness; IPv6
  literals split wrongly in the harness.
- Why it matters: plugin authors test against a rule that is not the one fdash enforces.
- Fix: one pure `networkAllows(url, allowlist)` in `contracts`, used by both, with one shared test
  table.

Resolution: fixed in b885873. One `networkAllows(url, allowlist)` in
`packages/contracts/src/plugins/network-allowlist.ts`, used by the worker's `task-http.ts` and the
SDK harness. Test: `network-allowlist.test.ts` (the shared table, with `:0443`, IPv6, userinfo,
backslash, trailing dot and hex IP cases) and `harness.test.ts` (`:0443` now allowed, as fdash
allows it).

**M5-17 (minor): plugin hosts and sandboxes run without a heap limit.**

- Where: `apps/server/src/main.ts:94-108` (`pluginWiring` has no `runtimeArgs`);
  `apps/server/src/plugins/plugin-dependencies.ts:107,131` default to `[]`; workers get
  `--max-old-space-size=1024` (`main.ts:119`, P-14) but the sandboxes they spawn replace
  execArgv and do not inherit it.
- Why it matters: brief 12 and P-14 bound memory per process so a runaway job does not take the
  container down; a plugin is the least trusted code and has no bound (Wasm linear memory neither).
- Fix: a configured `--max-old-space-size` for hosts and sandboxes (a `plugins` config key), a
  process test that an over-allocating sandbox is reported as crashed; optionally cap Wasm memory.

Resolution: fixed in 85c03c7. `plugins.maxHeapMegabytes` in `fdash.yaml` (default 256) gives hosts
and sandboxes `--max-old-space-size`. Tests: `plugin-process-limits.process.test.ts` "ends a task's
sandbox over its heap limit as crashed" and "ends a plugin host over its heap limit and keeps
serving the plugin"; `config.test.ts`. Not done: a Wasm memory cap (optional in the finding). Not
verified: that the heap tests fail without the limit (the fixture would allocate without bound).

**M5-18 (minor): Biome reports 29 warnings (5 at M4), some in shipped code.**

- Where: `packages/plugin-sdk/src/testing/fake-host.ts:101,120,130,132` (comma operator, part of the
  published SDK), `packages/web-core/src/modules/registry.ts:66,77` (accumulating spread),
  `packages/web-core/src/commands/tab-commands.ts:76` (unused parameter),
  `apps/web/src/features/drag/drag-layer.tsx:102` (confusing void type), `playwright.config.ts:5`
  (undeclared env var), `spikes/oq6-plugins/host/probes.mjs:39` (unused suppression), the rest in
  tests.
- Verified: the Biome section of the `pnpm check` log.
- Fix: fix them, then make Biome warnings fail `pnpm check` (or allow-list the remaining ones with
  reasons) so the count cannot grow again.

Resolution: fixed in f9dcfae and 0f9df4c. The code was changed, no rule weakened and no
suppression added (one unused suppression removed): statement bodies instead of comma operators,
no useless fragments, typed refs instead of `undefined as void`, the unused `tabDefaults`
parameter removed, `Object.fromEntries` and a loop instead of accumulating spreads in the module
registry, the literal key read through a typed object, the viewer pages' CSS rules ordered by
specificity (six more warnings in `ui/index.html` of the image and PDF viewers), and
`FDASH_E2E_PORT` declared in `turbo.json` (`globalPassThroughEnv`). `biome ci` now runs with
`--error-on-warnings` (`lint:biome`, used by `pnpm check` and CI). Test: `pnpm run lint:biome`
exits 0 with no warning; a file with a comma operator added made it exit 1 (removed again).

### Nit

**M5-19 (nit): `pnpm check` sits at the 2 minute budget of AGENTS.md.** Three runs: 165.1 s
(cold, other processes on the machine), 124.1 s and 119.4 s; ESLint (about 100 s) and Vitest
(about 104 s) dominate. Fix: profile ESLint's type-aware rules and the slowest test files before
the next milestone adds more.

Resolution: carried over to M6 (STATUS "Carried over", m6-plan item 13). `pnpm check` took 157.1 s
on the M5 fixes of 2026-12-22 (ESLint 104.6 s, Vitest 120.9 s).

**M5-20 (nit): the capabilities offered by the server are a hand copy.**
`apps/server/src/plugins/plugin-dependencies.ts:31-55` repeats `PLUGIN_CAPABILITIES` without
`columns`; a new capability needs two edits. Fix: derive it as `PLUGIN_CAPABILITIES` minus a
named `NOT_YET_OFFERED` list.

Resolution: fixed in 9fec539. `OFFERED_CAPABILITIES` is `PLUGIN_CAPABILITIES` minus
`NOT_YET_OFFERED` (`columns`). Test: `apps/server/src/plugins/plugin-dependencies.test.ts`.

**M5-21 (nit): the `files.stat`, `files.listDir` and `files.read` host imports are dispatched
twice** (`plugin-task-runner.ts:116-125`, `plugin-sandbox/operation-imports.ts:63-72`, each with
casts). Fix: one `serveFiles(files)` helper.

Resolution: fixed in f2ac4df. `TaskFiles.serve(method, params)` dispatches `files.*` for the task
runner and `operationImports`; covered by the existing task runner and operation import tests.

**M5-22 (nit): the 30 s backoff step cannot apply.** `crash-policy.ts:14-17`: the third failure
disables the plugin, so the third delay is never used; brief 8.10 says the same. Fix: clarify the
brief (two restarts, then disable) or count the disable from the fourth failure.

Resolution: not a defect in the code, because `crash-policy.ts` follows brief 8.10 as written (the
third failure disables). Recorded as OQ-14 in `open-questions.md` (default: no change); the comment
in `crash-policy.ts` now says the third step is unused (5ecefbd). Superseded by OQ-14 A:
`DEFAULT_CRASH_POLICY.backoffMs` is `[1_000, 5_000]`, brief 8.10 says two restarts then disable,
`crash-policy.test.ts` covers it, and m5-plan item 4 says so since the M5-13 fix.

**M5-23 (nit): `stageRemove` joins an unchecked id into paths.**
`fs-plugin-package-manager.ts:174-190` runs `rm(join(pendingDir, pluginId), { recursive: true })`
without the `PLUGIN_ID_PATTERN` guard that `cancelPending` (`:198`) has. Not reachable today
(core-api validates `PluginIdParams`). Fix: the same guard.

Resolution: fixed in c3f5469. `stageRemove` checks `PLUGIN_ID_PATTERN` first. Test:
`fs-plugin-package-manager.test.ts` "refuses to stage the removal of an id that is not a plugin id
(M5-23)".

**M5-24 (nit): some invalid packages fail as `IO_ERROR` instead of `VALIDATION_ERROR`.**
`zip-extract.ts:73-96`: a file `a` plus `a/b`, or names that differ only in case on a
case-insensitive filesystem, pass the duplicate check and fail in `mkdir`/`writeFile`. Fails safe.
Fix: compare case-folded keys and reject a file name that is another entry's directory.

Resolution: fixed in c3f5469. Names are compared case-folded and a file that is also another entry's
folder is refused, both as `VALIDATION_ERROR`. Test: `zip-extract.test.ts` "refuses %s as an invalid
package" (four cases).

**M5-25 (nit): a refused upload is drained without a limit.** `plugin-package-routes.ts:29` calls
`body?.resume()` after refusing (for example over `maxPackageBytes`). Fix: destroy the request
once more than the limit arrived.

Resolution: fixed in c3f5469. `drainAtMost` (`apps/server/src/transport/http/drain-body.ts`) reads
at most 1 MiB of a refused body, then destroys the request. Test: `drain-body.test.ts`.

**M5-26 (nit): the SDK does not validate outgoing frame params, and the asset containment check
misses another drive.** `packages/plugin-sdk/src/frame-page.ts` (`connect().call`) posts params
unchecked although brief 8.7 says both sides validate (the host does); in
`packages/adapters-node/src/plugins/fs-plugin-asset-reader.ts:24`, `relative(base, real)` is
absolute when the target is on another Windows drive. Fix: `parseFrameRpcParams` before `post`;
also refuse `isAbsolute(inside)`.

Resolution: fixed in 6330aee. The SDK's `call` validates params with `parseFrameRpcParams` and
rejects with `VALIDATION_ERROR` without posting; the asset reader's `isStrictlyInside` also refuses
an absolute relative path. Tests: `frame-page.test.ts` "refuses a call with invalid params without
sending it" and `fs-plugin-asset-reader.test.ts` "refuses a file on another Windows drive" (with
`path.win32`).

**M5-27 (nit): small leftovers.** ADR numbers 0022 and 0036 do not exist while
`docs/adr/README.md:3` says ADRs are numbered sequentially (note them as unused);
`PluginStore.checkKey` (`plugin-store.ts:88-96`) counts UTF-16 code units but says "characters".

Resolution: fixed in 9fec539. `docs/adr/README.md` notes the unused numbers 0022 and 0036; the KV
key limit and its error say UTF-16 code units. Docs and messages only.

## Checked and found correct

- Zip extraction: absolute paths, `..`, `.`, empty segments, backslash, `:`, control characters,
  non-UTF-8 names without the flag, symlink entries, encrypted entries and Zip64 are refused; at
  most 10,000 entries and 256 MiB declared; inflate bounded by the declared size with size and CRC
  verified; upload capped at 64 MiB while streaming; staging token 24 random bytes checked by a
  pattern before any path use, with TTL; built-in id collisions and reinstalling the same version
  refused; `applyPending` order remove, upgrade, install with restore on a failed upgrade.
- Manifest paths and ids: id `^[a-z0-9][a-z0-9-]{0,63}$`, version without `/`, entry, pages and
  icons through `pluginFile()`; manifest id and version must match their folders.
- Task network (`task-http.ts`): http and https only, `redirect: "manual"`, userinfo refused,
  default port enforced, `*.` matches subdomains only; a probe confirmed uppercase hosts,
  `host.evil.com`, `evil.com#@host`, backslash tricks, trailing dot, hex IPs and wrong ports.
- Process flags: `env: {}`, explicit execArgv, `--permission` with read access to the app and the
  plugin folder only, no writes, child processes, workers or addons; call timeouts kill the host.
- Wasm loader: the component is read and transpiled inside the sandboxed plugin process, glue
  imported from a `data:` URL, no on-disk cache, WASI imports refused.
- Plugin asset route: wildcard limited to `[A-Za-z0-9._/-]` without `.` or `..` segments, only
  page folders and `assets/`, realpath containment, enabled plugin and current version only; CSP
  `sandbox allow-scripts; default-src 'none'; ... frame-ancestors 'self'; base-uri 'none';
  form-action 'none'`, `nosniff`, `no-referrer`, set on error answers too; `immutable` on success
  only (`plugin-page-routes.test.ts` run separately: 6 of 6 passed).
- Capability URLs: stateless HMAC tokens, expiry checked on the server, access checked at issue
  and at use as the token's user, `Range` with 416, `ACAO: *`, active types served as
  octet-stream, tokens not logged; deny-all probes in `access.test.ts:212-216`.
- Frame RPC: `event.source` checked on both sides, params and results validated by the host and
  results by the SDK, file calls gated on `readsFiles`, `invokeCommand` only for the plugin's own
  commands, keys forwarded only from `appKeys`, theme names `--fd-*` and values at most 200
  characters.
- Command route: `control` on the plugin, `read` on each selected path, enabled plugin and
  declared command; `submitPlan` goes through plan access and path checks and every plugin plan
  has `requiresConfirmation`; `createDraft` needs `jobs.drafts`.
- Lifecycle: concurrent first calls share one activation; handshake failure releases the host;
  5 s call timeout, 5 min idle, backoff and window per brief 8.10; pending calls rejected when a
  host dies; the auto-disable notice is shown once.
- Architecture: dependency-cruiser clean; no `node:*` or zod in domain or application; the worker
  and the plugin host reach KV and settings only over IPC (one writer); plugin RPC validated on
  both sides by `RuntimePeer`; `vfs.read` content on binary streams; every plugin, package and
  restart use case calls `AccessPolicy` with a deny-all probe; every mutating plugin route is
  idempotent through core-api; `state.json` versioned with revision.
- Tests: no `.skip`, `.only` or `.todo` in the M5 diff; no new suppression without a reason; no
  `any` in plugin code; every `data-testid` of the plugin UI is in `docs/testing.md`; process
  tests write under temp folders in `.test-tmp`.

## Checklist

| #   | Item                                                         | Result                                                                                                                                                                                                                    |
| --- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Acceptance criteria                                          | 4 met, 2 partly (M5-10, M5-11); scope gaps M5-2, M5-3                                                                                                                                                                     |
| 2   | Hard constraints of brief 2, 4, 15                           | M5-1 (network permission), M5-17 (memory bound); otherwise held                                                                                                                                                           |
| 3   | dependency-cruiser                                           | clean                                                                                                                                                                                                                     |
| 4   | Change scenarios                                             | not worse: shared plugin host stays behind `PluginHostPool`, live installation behind `PluginPackageManager`, archive plugin proven by `archive-zip` and the fixture, Rust worker and Wasm plugins over the same protocol |
| 5   | Tests test behaviour                                         | yes; gaps M5-10, M5-11, M5-12                                                                                                                                                                                             |
| 6   | Security (brief 12)                                          | M5-1, M5-7, M5-17; nits M5-23 to M5-26                                                                                                                                                                                    |
| 7   | No `any`, `@ts-ignore`, unexplained suppressions             | held                                                                                                                                                                                                                      |
| 8   | UI tests through page objects, roles and documented test ids | held                                                                                                                                                                                                                      |
| 9   | Documentation                                                | M5-13, M5-15, docs part of M5-1                                                                                                                                                                                           |
| 10  | `MessageTransport` only, no file content in JSON             | held                                                                                                                                                                                                                      |
| 11  | `AccessPolicy` and idempotency                               | held                                                                                                                                                                                                                      |
| 12  | Stored formats, JSON Schema, structured paths                | held (pre-v1 exception for migrations)                                                                                                                                                                                    |
| 13  | Process tests 10 times                                       | held: 10 of 10 runs green                                                                                                                                                                                                 |
| 14  | Rust option open                                             | held: WIT is the single definition, plugin protocol free of Node types                                                                                                                                                    |
| 15  | Scattering                                                   | M5-5, M5-16, M5-20, M5-21                                                                                                                                                                                                 |
| 16  | No layout or input branches in components                    | held (`layout-selection.test.ts` in `pnpm check`)                                                                                                                                                                         |

## Re-review (2026-12-22)

Re-review of `dev` at `ffe745d` after the fixes (`git log cfc1667..ffe745d`, 24 commits, 213 files).
Each resolution line above was checked against the code; for the main fixes the fix was reverted
in a scratch copy to see whether the named test fails (marked "mutation" below; every reverted
file was restored, nothing of it is committed).

### What was run

| Command                                                                                                                                                           | Result                                                                                                        |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `flock .test-tmp/heavy.lock pnpm check`                                                                                                                           | exit 0 in 169.2 s: Biome 29 warnings, Vitest 414 files and 3289 tests passed, perf 4 files and 9 tests passed |
| `flock .test-tmp/heavy.lock pnpm test:process`                                                                                                                    | exit 0, 13 files and 98 tests passed (57.5 s); run once, not 10 times                                         |
| `FDASH_E2E_PORT=18084 flock .test-tmp/heavy.lock pnpm exec playwright test` with the 15 plugin specs listed under "What was run" above                            | exit 0, 52 passed in 2.4 min (desktop-chromium and android-chromium)                                          |
| Mutations: M5-4, M5-9 (`plugin-host-coordinator.ts`), M5-7 (`frame-channel.ts`, `frame-host.ts`), M5-6 (`plugin-shutdown.ts`, two), M5-5 (`handshake-refusal.ts`) | the named tests failed with each fix reverted and passed again after restoring it                             |

### Findings of the first pass

| Finding | Status                | Evidence                                                                                                                                                                                                                                                                                                                                                                                               |
| ------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| M5-1    | verified              | `fork-plugin-host-pool.ts:76` and `plugin-task-runner.ts:76`, `plan-sandboxes.ts:204` launch with `allowNetwork: false`; `PluginHostSpec.network` is gone; `plugin-process-limits.process.test.ts:75` connects to a real listener and asserts `connections === 0` (with `--allow-net` the fixture reaches it); `architecture.md:351`, `plugins.md:64` agree                                            |
| M5-2    | verified              | checkboxes: `plugin-dialogs.tsx` with `excludedOperations` (`submit-plan.ts:32-49`); forms: `plugin-forms.ts`, `pending-forms.ts`, `plugin-commands.ts` `openForm`; columns: `plugin-columns.ts`, `use-plugin-column-cells.ts`, `OFFERED_CAPABILITIES` now includes `columns`; e2e `desktop-plugins.spec.ts:90`, `:133`, `:158` and the mobile twins passed                                            |
| M5-3    | verified, see M5-28   | `plugin-settings.ts` (masked view, schema check, revision), route `revision: "required"`, `mutating: true`; deny-all probes `access.test.ts:231-235`, `route-probes.ts:189-191`; e2e `desktop-plugins.spec.ts:108` passed. One path still returns part of a stored secret (M5-28)                                                                                                                      |
| M5-4    | verified (mutation)   | `plugin-host-coordinator.ts:105` counts a timeout only on the current slot; `plugin-host-coordinator.test.ts:166` fails without the slot check                                                                                                                                                                                                                                                         |
| M5-5    | verified (mutation)   | one `incompatibility` (`plugin-compatibility.ts`) used at `plugin-host-coordinator.ts:216`, `plugin-task-runner.ts:159`, `plan-sandboxes.ts:223`; four tests in `plan-sandboxes.test.ts` and `plugin-task-runner.test.ts:241` fail when the refusal is skipped                                                                                                                                         |
| M5-6    | verified (mutation)   | `stopPluginWork` (`plugin-shutdown.ts:35-46`) used by `DisablePlugin`, `RemovePlugin` and `stoppingPluginDirectory`, wired in `core-api/src/core/create-core.ts:146`; `plugin-shutdown.test.ts:85,99` fail without the wrapper, `plugins.test.ts` (M5-6) fails when only tasks are cancelled. Drafts and interrupted jobs are not cancelled but fail at launch (`plan-plugins.ts:30`), which is enough |
| M5-7    | **reopened**          | the second `ready` and the second `load` close the channel and the tests prove it (mutation), but a navigated document can still call before its `load` event; see "Reopened" below                                                                                                                                                                                                                    |
| M5-8    | verified              | `FRAME_RPC.invokeCommand` takes `{ commandId }`, answers `z.null()`; `frame-host.ts:23` documents fire and forget; `frame-host.test.ts`                                                                                                                                                                                                                                                                |
| M5-9    | verified (mutation)   | slot identity in `#activate` (`plugin-host-coordinator.ts:204`); `plugin-host-coordinator.test.ts:184` fails when any slot counts as current                                                                                                                                                                                                                                                           |
| M5-10   | verified              | `archive-plugin-fixture.ts` has `pack` (`output: "file"`); `plugin-mounts.process.test.ts:117` packs and opens the result as a mount (passed)                                                                                                                                                                                                                                                          |
| M5-11   | verified              | `e2e/pages/viewers.ts:86-104` reads `--fd-*` in the frame; `desktop-viewers.spec.ts:36` and the mobile spec check it after a theme change (passed)                                                                                                                                                                                                                                                     |
| M5-12   | verified              | `plugin-process-limits.process.test.ts:85`: `fetch` and `net.connect` from a real task sandbox both fail, `connections === 0`                                                                                                                                                                                                                                                                          |
| M5-13   | **reopened**          | no resolution line and still stale; see "Reopened" below                                                                                                                                                                                                                                                                                                                                               |
| M5-14   | verified              | `pending-area.ts` `removeFinished` runs first in `applyPendingChanges`; `fs-plugin-package-manager.test.ts` (M5-14) leaves exactly that folder, which nothing else removes                                                                                                                                                                                                                             |
| M5-15   | verified (superseded) | the resolution line says "reserved, no bump", but `3de2859` applied OQ-15 A: both messages and their supervisor case are gone, `WORKER_PROTOCOL_VERSION = 8` (`worker-protocol.ts:25`); no sender or handler left (grep). Empty folders of a failed operation are still removed (`plugin-operation.ts:104-108`)                                                                                        |
| M5-16   | verified              | one `networkAllows` (`contracts/src/plugins/network-allowlist.ts:21`) used by `task-http.ts:32` and `fake-host.ts:171`; shared table in `network-allowlist.test.ts`                                                                                                                                                                                                                                    |
| M5-17   | verified, see M5-29   | `pluginRuntimeArgs` (`plugin-dependencies.ts:126-129`) gives hosts and every sandbox `--max-old-space-size`; config key and default in `contracts/src/config.ts`. The two heap tests do not prove the limit (M5-29)                                                                                                                                                                                    |
| M5-18   | **open**              | no resolution line; `pnpm check` still reports 29 Biome warnings, the same files as in the first pass                                                                                                                                                                                                                                                                                                  |
| M5-19   | open (nit)            | no resolution line; `pnpm check` took 169.2 s (ESLint 104.0 s, Vitest 122.4 s), above the 2 minute budget                                                                                                                                                                                                                                                                                              |
| M5-20   | verified              | `NOT_YET_OFFERED` is empty since columns landed (`plugin-dependencies.ts:37`); `plugin-dependencies.test.ts` compares with `PLUGIN_CAPABILITIES`                                                                                                                                                                                                                                                       |
| M5-21   | verified              | `TaskFiles.serve` used by `plugin-task-runner.ts:82` and `operation-imports.ts:62`                                                                                                                                                                                                                                                                                                                     |
| M5-22   | verified (superseded) | OQ-14 A: `DEFAULT_CRASH_POLICY.backoffMs` is `[1_000, 5_000]` (`crash-policy.ts:16`), brief 8.10 reworded; `crash-policy.test.ts:8` covers 1 s, 5 s, disable at the third failure. The resolution line above still says "default: no change"                                                                                                                                                           |
| M5-23   | verified              | guard at the top of `stageRemove` (`fs-plugin-package-manager.ts:179`); the test's id `demo/../demo` would otherwise resolve to the installed `demo` and stage its removal                                                                                                                                                                                                                             |
| M5-24   | verified              | case-folded keys and `fileUsedAsFolder` in `zip-extract.ts`; `zip-extract.test.ts` "refuses %s as an invalid package" (four cases)                                                                                                                                                                                                                                                                     |
| M5-25   | verified              | `drainAtMost` (`drain-body.ts`), 1 MiB in `plugin-package-routes.ts`; `drain-body.test.ts`                                                                                                                                                                                                                                                                                                             |
| M5-26   | verified              | `frame-page.ts:186` validates before posting; `isStrictlyInside` refuses an absolute relative path (`fs-plugin-asset-reader.ts:45`); tests as named                                                                                                                                                                                                                                                    |
| M5-27   | verified              | `docs/adr/README.md:4`; `plugin-store.ts:34,99` say UTF-16 code units                                                                                                                                                                                                                                                                                                                                  |

### Reopened

**M5-7 (reopened, should fix): a navigated frame can still use the plugin's frame RPC until its
`load` event.**

- Where: `packages/web-core/src/plugins/frame-host.ts:96` (after the first page's `ready` every
  valid `rpc.call` is answered) and `apps/web/src/infrastructure/frame-channel.ts:26-29` (the channel
  closes only on the frame's second `load`).
- Failure scenario: a benign viewer with `permissions.fs: "read"` shows a link; the user follows it
  inside the frame. The third-party document's scripts run while it is parsed, long before the
  iframe's `load` event (which it can delay at will with a resource that never finishes). It does
  not send `ready` (that would close the host); it posts `{ type: "rpc.call", method: "fileUrl", ... }`
  directly. `event.source` is still the frame's window, the host is started and not closed, and the
  answer is posted to `iframe.contentWindow` with target `"*"`, that is to the new document: a
  capability URL with `Access-Control-Allow-Origin: *` for any file the owner can read. The new
  tests prove the two closing rules, not this window.
- Fix: bind the connection to the document that received `init`: the host puts a random per-page
  token in `init`, the SDK sends it with every `rpc.call`, and the host ignores (and closes on) a call
  without it. A frame protocol bump; a `frame-host.test.ts` case "an rpc.call without the init token is
  not answered".

Resolution: fixed in 0bbcfe2 and ff60d68 (the e2e log viewer fixture). Frame protocol 2: `connectFrame` draws a token of 128 random bits
per connection (`apps/web/src/infrastructure/frame-token.ts`, `crypto.getRandomValues`, no
fallback), `FrameHost` sends it in `init` and closes on any `rpc.call`, `key` or `focus.leave`
without it, and the SDK's `connect` keeps the token of the first `init` and sends it with every
such message. New capability `frame.v2`; `frame.v1` is withdrawn (`WITHDRAWN_PLUGIN_CAPABILITIES`,
not offered), so a protocol 1 page is refused at install; the built-in viewers (text 1.0.2, image
1.1.2, PDF 1.0.2) and the template require `frame.v2`; `docs/plugins.md`, `architecture.md`,
ADR-0020 and the decisions log updated. Posts still go to target `"*"`: the frame's origin is
opaque, so no concrete target exists; only the answer to a call the first page made just before it
navigated can still reach the next document before the second `load` (recorded in the decisions
log). Tests: `frame-host.test.ts` "an rpc.call without the init token is not answered and closes
the host" (no token, a wrong one, a number) and "closes on a key or focus message without the init
token" both failed with the token check reverted; `frame-page.test.ts` "sends the token of the
first init with every message after ready"; `frame-token.test.ts`; `frame-channel.test.ts` "carries
a fresh random token per connection"; contract and capability tests. E2E: the 15 plugin, viewer,
archive, file type and folder download specs on both projects; the first run failed 5 tests
because the hand-written e2e log viewer fixture still spoke protocol 1 (`frame.v1`, refused), and
passed after ff60d68: 52 passed on desktop-chromium and android-chromium. `pnpm test:process`:
13 files, 98 tests passed (run once, not 10 times).

**M5-13 (reopened, should fix): progress documents are still stale** (no resolution line).

- `docs/progress/m5-plan.md`: all six acceptance boxes but one unticked; L5 row "next"; item 4
  still "1 s, 5 s, 30 s" (OQ-14 A); item 6 "planned"; item 7 "the SDK has no `t.http` helper yet";
  item 8 "providers and operations with L6"; items 8 and 19 still name `outputDone` (removed,
  OQ-15 A); item 25 "planned".
- `docs/architecture.md:6` still "Current state (M2: read-only desktop UI)"; `:674` names
  `fdash:plugin@0.1.0` and `:693` `@0.4.0` while the `.wit` files declare `@0.5.0`.
- `docs/progress/STATUS.md`: "Current" says M5 in progress (fine until the tag), but "Carried over"
  still lists M1-17 and G16/G21 for M5 (lines 158, 161), C-32 says plugin settings have no
  revision (they have one since 8db9c36, ADR-0019) and C-35 says `outputDone` "stays reserved".
- This file: the resolution lines of M5-15 and M5-22 describe the defaults that OQ-15 A and
  OQ-14 A replaced.
- Fix: update them as listed and tick the acceptance criteria with the evidence below.

Resolution: fixed 2026-12-22 in the commit that adds this line. `m5-plan.md`: all six acceptance
boxes ticked with their evidence, L5 done, item 4 backoff 1 s and 5 s (OQ-14 A), item 6 done
(WIT `fdash:plugin@0.5.0`, generator, staleness test), item 7 names `t.http.fetch`, items 8 and 19
no longer name `outputDone` (removed, OQ-15 A), item 8 done with G21 resolved and G16 moved to M6,
item 25 in progress. `architecture.md`: heading "Current state (M5: plugins)" with a paragraph on
M3 to M5, WIT `@0.5.0` in both places (and in a `bindgen.ts` comment). `STATUS.md`: M1-17 and G21
leave "Carried over" (resolved in M5), G16 and M5-19 carried to M6 (also m6-plan item 13), C-32
superseded by the settings revision (8db9c36), C-35 and C-70 say `outputDone` and `partialFile` were
removed. The resolution lines of M5-15 and M5-22 name OQ-15 A and OQ-14 A. Docs only; no test.

### New findings

**M5-28 (should fix): an unreadable settings file sends part of a stored secret to the browser.**

- Where: `packages/adapters-node/src/plugins/json-plugin-settings-repository.ts:54` puts
  `read.message` into `details.reason`; that message comes from
  `packages/adapters-node/src/storage/atomic-json-file.ts:22`, which embeds V8's `JSON.parse` error,
  and V8 quotes the text around the error position (checked: `{"apiKey": sk-secret123}` gives
  `Unexpected token 's', ...""apiKey": sk-secret1"... is not valid JSON`). `toApiError` passes
  `details` through, so `GET /plugins/:id/settings` answers it.
- Failure scenario: a settings file damaged by hand editing or a full disk; the plugins page opens
  the settings dialog and the error body carries up to about ten characters of a secret, against
  brief 8.8 ("secrets are never sent back to the UI").
- Fix: for plugin settings, report only that the file is unreadable (no parser text) and log the
  parser error without the snippet; a repository test with a broken file holding a secret that
  asserts the error details do not contain it.

Resolution: fixed in 1622bad, at the source for every JSON store: `readJsonFile` reports
`<file> is not valid JSON`, plus `at position N` when V8 names one, never the parser's message.
The same path fed `details.reason` of the plugin state (`plugins/state.json`), per-user JSON files
(user settings) and the generic user data store, which are fixed with it. A plugin settings file
that parses but does not match its format reports a fixed reason instead of the zod issues. The
repository has no logger, so nothing is logged (the error itself names the file). Tests:
`atomic-json-file.test.ts` "reports %s as invalid without quoting it" (four broken files holding
`sk-secret123`) and `json-plugin-settings-repository.test.ts` "reports a broken file %s without any
of its text"; both failed with the old message (five cases).

**M5-29 (should fix): the heap limit tests pass without the heap limit.**

- Where: the `hog` fixture allocates without bound (`apps/server/src/test-support/plugin-fixtures.ts:48-51`);
  `plugin-process-limits.process.test.ts:96` and `:104` only assert that the process ended as
  crashed. Without `--max-old-space-size` Node's default heap limit ends it the same way, only a
  few seconds later, within the 30 s and 60 s timeouts. The second test's name says "keeps serving
  the plugin" but nothing asserts a later call.
- Failure scenario: `pluginRuntimeArgs` loses the flag in a refactor (or a sandbox path stops
  passing `runtimeArgs`) and both tests stay green: M5-17 regresses silently. Checklist item 5.
- Fix: let the fixture allocate a bounded amount clearly above the test limit and far below
  Node's default (for example 300 MB against 96 MB) and report success when it gets there, so the
  test fails without the limit; assert that a following call of the plugin succeeds.

Resolution: fixed in 9c21df6. The `hog` command and task keep about 320 MB (40 arrays of 8 MB) and
then answer with the amount. The sandbox test asserts the job failed as crashed and that a
following `pid` task succeeds; the host test asserts that a following `echo` command is answered
(retried for up to 15 s across the 1 s restart backoff). With `--max-old-space-size` removed from
`pluginRuntimeArgs` both tests failed ("expected 'succeeded' to be 'failed'", and the hog command
answered `ok: true`); restored, all four tests of the file passed.

**M5-30 (nit): plugin column values are cached across users.**

- Where: `packages/application/src/use-cases/plugin-columns.ts:72-80`: the cache key is plugin,
  version, column, path, size and modification time; the value was computed by a call made as the
  first caller (`pluginHosts.call(..., identity)`).
- Failure scenario: with several users (checklist change scenario "multiple users") a plugin whose
  column depends on the caller (its `user` KV scope, user settings) shows one user's value to
  another. Not reachable in v1 (one owner).
- Fix: add the caller's id to the key, or document that column values must not depend on the
  caller.

Resolution: fixed in 54bd609. The cache key starts with the caller's user id. Test:
`plugin-columns.test.ts` "keeps one user's values from another" (owner, guest, owner again: two
plugin calls); it failed with the id taken out of the key.

### Changes since the first review, by checklist item

- New routes (item 11, AGENTS.md rule 17): `getPluginSettings`, `updatePluginSettings`,
  `submitPluginForm`, `cancelPluginForm` and `computePluginColumn` each call `AccessPolicy` first
  (`manage` for settings, `control` for forms and columns, plus `read` on every column path through
  `readableProvider`) and have deny-all probes in `access.test.ts:211-235` and
  `route-probes.ts:189-212`. All four mutating routes are `mutating: true`, so core-api runs them
  through `runIdempotent`; the settings change also needs `If-Match` (`revision: "required"`).
- Write-only secrets (item 6): `view()` in `plugin-settings.ts` leaves secret fields out of
  `values` and answers only set or not set; validation problems carry the key and a fixed message,
  never the value (`domain/src/plugin-form.ts`); Fastify runs with `logger: false` and nothing logs
  request bodies; the web form uses `type="password"` with `autocomplete="new-password"` and sends
  a secret only when typed. The one leak found is M5-28. The idempotency fingerprint holds the
  request JSON, secret included, in server memory for at most 10 minutes (ADR-0017); acceptable,
  the same process stores the secret.
- Plugin process limits (items 2, 6): no `--allow-net` for hosts or sandboxes, proven by process
  tests against a real listener; heap limit on every plugin process, configured by
  `plugins.maxHeapMegabytes`; its tests are weak (M5-29).
- `stopPluginWork` (item 15): one function for disable, removal with effect now, auto-disable and
  handshake failure; no re-entrancy problem with the coordinator (the coordinator has deleted the
  slot before it calls `autoDisable` or `fail`, and `stop` only releases).
- Worker protocol 8 (OQ-15 A, items 10, 14): both message kinds are gone from the schema, the
  supervisor and the `WorkerPool` port; the version bump makes an old worker fail its `ready`
  check rather than misread messages; brief 7.3, ADR-0003 and architecture.md were updated. The
  brief was changed under the owner's delegation of 2026-12-22 (decisions-log line 570).
- Crash policy (OQ-14 A): two restarts (1 s, 5 s), the third failure within 10 minutes disables;
  code, test and brief 8.10 agree; m5-plan item 4 does not (M5-13).
- Items 3, 7, 8, 10, 12, 16 held: dependency-cruiser clean, no new suppression without a reason, no
  `any`, new `data-testid` values documented (the architecture test passes), the new stored format
  (`plugin settings` version 2 with revision) has a migration from version 1, new contract schemas
  pass the JSON Schema test, column paths are `VfsPath`s on the wire.
- Item 13: `pnpm test:process` ran once in this re-review (green); the 10-run evidence is from the
  first pass and the process code changed since (`plugin-process-limits.process.test.ts` is new).

### Acceptance criteria (brief 16, M5)

| Criterion                                                                                      | State | Evidence                                                                                                                                                              |
| ---------------------------------------------------------------------------------------------- | ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A plugin is installed from a package and removed without rebuilding, with a controlled restart | met   | `e2e/plugin-admin.spec.ts` passed on both projects                                                                                                                    |
| Disabling and enabling work without a restart                                                  | met   | enable and disable routes and UI (`desktop-file-types`, `*-folder-download` passed); a disable now also stops plan and download jobs and mounts (M5-6)                |
| Killing a plugin host does not affect the UI or running jobs                                   | met   | `plugin-isolation.process.test.ts` passed                                                                                                                             |
| The movie-organizer contract test passes                                                       | met   | `plugin-movie-organizer.process.test.ts` passed; deselecting operations is now possible in the preview (M5-2), though the movie organizer's test does not exercise it |
| The fake archive plugin passes all four actions without core changes                           | met   | `plugin-mounts.process.test.ts:64` (browse), `:85` (copy out), `:117` (pack), `:98` (unpack) passed                                                                   |
| A viewer page in an iframe receives the theme and a file and forwards Escape                   | met   | `desktop-viewers.spec.ts:36` (theme and its change) and the Escape test, mobile twins, passed                                                                         |

### Verdict

**Not ready for `m5-done`.** All six acceptance criteria are met and verified, and 23 of the 27
first-pass findings are verified fixed (M5-4, M5-5, M5-6 and M5-9 also by reverting the fix). What
still blocks a clean review under `review-checklist.md`: M5-7 is only partly fixed and leaves a
benign plugin's file access to a third-party page (security, item 6); M5-28 sends part of a secret
to the browser, which the plugin settings work was meant to rule out; M5-13 leaves the plan, STATUS
and architecture documents contradicting the code (item 9); M5-18 (29 Biome warnings) has no
resolution. M5-29 should be fixed with them because M5-17's protection is otherwise untested.
M5-19 and M5-30 are nits and may be recorded instead. No finding is a blocker in the sense of
broken behaviour for the single owner; after these fixes and a green `pnpm test:process` 10 times
in a row, the next pass should be short.

## Closing (2026-12-22)

All re-review findings have a "Resolution:" line: M5-7 (frame protocol 2 with a per-page token),
M5-13, M5-18, M5-28, M5-29 and M5-30 are fixed (merge 6c97409); M5-19 (`pnpm check` over two
minutes) is carried to M6. Final verification on 6b3c199: `pnpm check` green, `pnpm test:process`
98 of 98 passed 10 times in a row, the full Playwright suite 342 of 342 on desktop and Android, CI
green. The review is clean: M5 is tagged `m5-done`.
