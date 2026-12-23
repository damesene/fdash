# M6 review: hardening and release

Independent review of `git log m5-done..1849bd3` (100 commits, 825 files, +42,578 / -3,431) against
`docs/brief.md` (sections 2, 4, 12, 13, 15 and 16), `AGENTS.md`, `docs/progress/m6-plan.md` (items 1
to 18), `docs/progress/m6-change-amplification.md`, `m6-accessibility.md`, `m6-performance.md` and
`docs/progress/review-checklist.md`. Read: renditions (application use cases, renderer, token,
cache, the built-in `renditions` plugin, `--allow-worker` grant), the content probe and file hints,
the `thumbnails` module, upload limits, CSP and response headers, F-07 paging, G45 name rules, G16
framing, the viewer page shell in the SDK, the `startCore` composition and the fetch transport, the
desktop app (`apps/desktop`: main, preload, core utility process, `fdash:` scheme, window channel,
byte channel, packaging), the release workflow and `tooling/release`, the tabs work, the
accessibility pass, the e2e fixtures (`csp`, page clock) and the docs. Date: 2026-12-23.

Severities used in this review (the task asked for these instead of the major/minor scheme of the
earlier reviews): **blocker** (must be fixed before `v0.9.0` or `desktop-v0.1.0` is tagged),
**should fix** (before `m6-done`, or explicitly moved by the owner), **nit**, **later** (after 0.9,
recorded). Every finding was checked against the code at `c7f36f9`, plus the core benchmark suite
merged afterwards (`0714e74a`, `0a4376fb`, section "Core benchmark suite"); findings that could not be
confirmed are left out.

**Verdict of the first pass: not clean** (4 blocker, 13 should fix, 12 nit, 6 later). See "Verdict".

## What was run

| Command                                                                                                                         | Result                                                                                                                                                                                                                                                                                                                                              |
| ------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `flock .test-tmp/heavy.lock pnpm check`                                                                                         | exit 0 in 140.1 s at `c7f36f9`; after the merge 147.9 s, all steps green except Biome formatting of this review's own Markdown tables (formatted before the commit): typecheck, Biome (1 info: `noUselessFragments` in a test), dependency-cruiser and architecture tests, Knip, ESLint, Vitest 496 files and 3800 tests, perf 6 files and 14 tests |
| `flock .test-tmp/heavy.lock pnpm check:module-removal <name>` for the 12 modules of `packages/web-core/src/modules/registry.ts` | all 12 exit 0 (filter, bookmarks, tab-sets, job-times, clear-finished, retry, command-categories, pull-to-refresh, edge-swipe, folder-download, share-target, thumbnails): the app type-checks and its unit and web tests pass without each                                                                                                         |
| `flock .test-tmp/heavy.lock pnpm test:process`, 10 times in a row                                                               | 10 of 10 runs exit 0, 113 of 113 tests each (at `c7f36f9`, before the benchmark merge); once more after the merge: 18 files and 114 tests passed (the benchmark smoke test added)                                                                                                                                                                   |
| `docker build` plus `tooling/docker/check-image.sh`                                                                             | build OK; all image checks passed: 308 MB (budget 320 MB), healthy hardened start with PUID/PGID and with `--user`, controlled restart (exit 75) healthy again, PUID 0 refused, `docker stop` 208 ms with exit code 0                                                                                                                               |
| Not run                                                                                                                         | Playwright (CI runs it; the review touched no UI), `deploy/verify.sh` (not cheap: it builds the image and three containers), the packaged desktop app (needs a display and the release build)                                                                                                                                                       |

## Acceptance criteria (brief 16, M6)

| Criterion                                                                         | State   | Evidence                                                                                                                                                                                        |
| --------------------------------------------------------------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `docker compose up` on a clean machine works end to end following only the README | not met | `deploy/verify.sh` passed on 2026-12-21 (m6-plan); the run by a person on a clean machine is still open (m6-plan acceptance criteria), and the README it would follow is stale (M6-2). See M6-4 |

The brief's M6 scope list: CSP (done, item 9), upload limits (done, item 10), final Docker image with
PUID/PGID and health check (done, items 1 to 4), README with the compose example (done in substance,
stale status, M6-2), performance pass (done, item 12, open findings recorded in m6-performance.md),
accessibility pass (done, item 11, L2 to L9 later), renditions phase 1 (done), About (done), release
workflow with draft releases (done, owner's first tag open).

## Plan items

| #   | Item                                    | State              | Evidence and gaps                                                                                                                                                                                                                |
| --- | --------------------------------------- | ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1-4 | Docker image, PUID/PGID, health, checks | done               | `Dockerfile`, `tooling/docker/entrypoint.sh` (PUID 0 refused, `setpriv --clear-groups --no-new-privs`), `stage-runtime.mjs`, `check-image.sh`; see "What was run". The staged runtime has no `LICENSE` (M6-3)                    |
| 5   | README                                  | done, stale        | M6-2                                                                                                                                                                                                                             |
| 6   | `deploy/` example and `verify.sh`       | done               | not re-run                                                                                                                                                                                                                       |
| 7   | Startup measurement in CI               | done               | `tooling/startup/measure-startup.mjs`                                                                                                                                                                                            |
| 8   | Web time to first listing               | open (optional)    | M6-17                                                                                                                                                                                                                            |
| 9   | CSP                                     | done               | `security-headers.ts` (`APP_CSP`, `DEFAULT_CSP`, plugin page policy), `content-headers.ts`, `rendition-headers.ts`; e2e `csp` auto fixture fails any test with a violation (`e2e/fixtures/test.ts:52-59`)                        |
| 10  | Upload limits                           | done               | `upload-file.ts:78-80` (Content-Length), `:205-216` (chunked body cut at the limit), temp file removed; `GET /me` `limits.maxUploadFileBytes`; M6-24 (name rules on `PUT /fs/upload`)                                            |
| 11  | Accessibility pass                      | done               | axe scans in both themes; L2, L3, L5 to L9 later (m6-accessibility.md)                                                                                                                                                           |
| 12  | Performance pass                        | done               | m6-performance.md; "Found and not changed" items recorded there (M6-32)                                                                                                                                                          |
| 13  | F-07, G45, G16, M5-19                   | done except M5-19  | F-07: `completedStepRefs` keyset page, SQLite schema 6; G45: domain `NameRules`, adapter probe, question `invalidName`; G16: `contracts/src/ipc/framing.ts`; M5-19: 133 to 140 s, over the 2 minute budget (M6-17); M6-23 (COM0) |
| 14  | Release workflow                        | done, docs stale   | `release.yml` (SHA-pinned, `permissions: {}` at top, least privilege per job, tag via `env`), `tooling/release`; M6-1 (desktop build version), M6-7 (`ci.yml` pins)                                                              |
| 15  | About, desktop version, artifact names  | done               | `about-dialog.tsx`, `electron-builder.config.cjs` `artifactName` gives `fdash-desktop-0.1.0-core-0.9.0-linux-x64.AppImage`                                                                                                       |
| 16  | Viewer never waits forever              | done               | e2e with an aborted content request                                                                                                                                                                                              |
| 17  | Faster viewer open                      | done               | decisions-log 2026-12-22                                                                                                                                                                                                         |
| 18  | Change amplification                    | partly             | A1 to A6 done and verified in code; B1 to B7 planned (M6-16, M6-17); new hotspots M6-9, M6-29                                                                                                                                    |
| -   | Renditions phase 1 (brief 16 M6)        | done, with defects | M6-5 (EXIF thumbnail bypasses the pixel cap), M6-8 (probe), M6-10 (timing assertion), M6-18 (doc text)                                                                                                                           |
| -   | Desktop app `desktop-v0.1.0`            | done, with defects | M6-1, M6-6, M6-15, M6-28, M6-30                                                                                                                                                                                                  |

## Findings

### Blocker

**M6-1 (blocker for `desktop-v0.1.0`): a packaged desktop app reports web build `dev` against core
`0.9.0`, so it suggests a reload on every start.**

- Where: `apps/web/src/infrastructure/version-watcher.ts:5` (`CLIENT_BUILD =
  import.meta.env.VITE_FDASH_BUILD ?? "dev"`); only the `Dockerfile:7` sets `VITE_FDASH_BUILD`;
  `.github/workflows/release.yml` job `desktop-build`, step "Install and build" (about line 213)
  runs `pnpm build` without it; `apps/desktop/src/main/main.ts:100-104` gives the packaged core the
  root `package.json` version; `packages/web-core/src/sync/version-check.ts:21` answers
  `reloadSuggested` when the builds differ. About would also show an extra web build row.
- Why: every start of the released app offers a reload that cannot help. The Electron e2e test runs
  the repository build, where both sides say `dev`, so nothing catches it.
- Verified: code trace of the four places above; not seen in a running packaged app.
- Fix: set `VITE_FDASH_BUILD` to the root version in `desktop-build` before `pnpm build` (or read it
  in the desktop staging), and add a check against the packaged build (no reload offer, About shows
  one core version). Owner: no.

**M6-2 (blocker for `v0.9.0`): the README still describes the M5 state and becomes the Docker Hub
overview at release.**

- Where: `README.md:8-12` ("M0 to M4 are done, M5 (plugins) is in progress ... until the first
  release (v0.9.0), build the image"); `README.md:236-238` ("fdash migrates its stored formats at
  startup"), which is wrong before v1: per-user JSON in an older version is moved aside to `*.old`
  (`packages/adapters-node/src/storage/json-user-data-store.ts`, AGENTS.md pre-v1 exception);
  `README.md:117-123` "Every key with its default" omits the root keys `label` and `windowsNames`
  (`packages/contracts/src/config.ts:15-24`); the quick start and `deploy/compose.yml:49`
  (`image: fdash:latest`) only build locally; nothing describes the 0.9 features beyond M4 (list
  thumbnails and image renditions, viewers, plugins) except the `renditions` config key at line 145.
  `docs/releasing.md` step 2 requires a current README.
- Fix: status "0.9.0, first release" with the image names; `docker pull damson/fdash:0.9.0` in the
  quick start (keep "or build"); the pre-v1 upgrade rule; the two root keys; a short feature list
  with thumbnails and the desktop preview. Owner: only which image `deploy/compose.yml` names.

**M6-3 (blocker for both releases): licence texts and third-party notices are not shipped in full.**

- Where: `tooling/docker/stage-runtime.mjs` copies `package.json`, `dist`, `node_modules`,
  `apps/web/dist` and the plugin folders, not `LICENSE` (grep: no `LICENSE` in it, in
  `tooling/desktop/stage-desktop.mjs` or the `Dockerfile`), so neither the image nor the desktop
  `resources/core` carries the AGPL text. `plugins/renditions/vite.config.ts:13-24` copies wasm-vips'
  MIT `LICENSE` and its notices table, but the bundled libvips, glib, libexif and libheif parts are
  LGPL-3.0 and no LGPL-3.0 or GPL-3.0 text is shipped; the plugin's `THIRD-PARTY-NOTICES.md` says the
  texts are in `dist/licenses/`, but `wasm-feature-detect` (Apache-2.0) and `thumbhash` (MIT) have
  none there. The web bundle strips the React, Radix, lucide and dnd-kit notices and ships no
  aggregate notice file.
- Why: publishing the image and the desktop artifacts distributes these components; LGPL-3.0
  requires its text and a way to obtain the corresponding source.
- Fix: copy `LICENSE` and a top-level `THIRD-PARTY-NOTICES.md` into the staged runtime and the
  desktop stage; ship the LGPL-3.0 and GPL-3.0 texts under `dist/licenses/wasm-vips/`; add the
  missing texts; generate a licence file for the web bundle at build time; add an image check that
  `/app/LICENSE` exists. Electron's own `LICENSE` and `LICENSES.chromium.html` are added by
  electron-builder. Owner: yes, whether the upstream wasm-vips 0.0.20 release link is enough as the
  source offer or fdash mirrors that source with each release.

**M6-4 (blocker for `v0.9.0`, owner step): the M6 acceptance criterion is not yet met.**

- Where: m6-plan "Acceptance criteria": the run on a clean machine following only the README, by a
  person, is open.
- Fix: after M6-2, the owner (or someone on a clean machine) follows only the README; record the
  result in m6-plan. Owner: yes (it is the owner's step).

### Should fix

**M6-5 (should fix): a crafted EXIF thumbnail skips the renditions plugin's 24 megapixel cap.**

- Where: `plugins/renditions/src/render-image.ts:33-43` decodes the embedded thumbnail and returns
  before the `MAX_PIXELS` check at line 44; `embeddedThumbnail` (`:85-95`) checks only that the
  thumbnail is a JPEG, at least `maxEdge` long and of the main image's aspect ratio, never its pixel
  count, and the main header's size is not checked on this path either.
  `docs/architecture.md` ("Built-in plugin", Renditions) says "header checks before decoding (64
  MiB, 24 MP)".
- Why: a file whose header and EXIF thumbnail both claim 65535x65535 passes; wasm-vips still decodes
  thousands of pixels square and the Squoosh fallback tries a full decode. Listing a folder with
  thumbnails on is enough. Contained by the call timeout and host recycling, but it spikes host
  memory repeatedly.
- Fix: apply `MAX_PIXELS` to the main header and the thumbnail header before the embedded path; a
  test with a forged header. Owner: no.

**M6-6 (should fix): the desktop app has no permission request or check handler.**

- Where: no `setPermissionRequestHandler`, `setPermissionCheckHandler` or `web-contents-created` in
  `apps/desktop/src` (grep); the window is set up in `apps/desktop/src/main/app-window.ts:132-162`.
- Why: Electron grants permission requests by default (media, geolocation, notifications, HID,
  serial, ...); any script in the app page would get them silently, unlike in a browser.
- Fix: deny every request and check by default in `main.ts`, allow only what the app needs; block
  `will-attach-webview`. Owner: no.

**M6-7 (should fix): `ci.yml` and the setup action pin actions by tag, not by commit SHA.**

- Where: `.github/workflows/ci.yml:24,36,50,62,72,92,99,114,125,126,128`;
  `.github/actions/setup/action.yml:6-7`. `release.yml` and `cla.yml` pin by SHA. Unchanged since
  `m5-done`, but part of release readiness.
- Fix: pin to SHAs with a version comment, as in `release.yml`. Owner: no.

**M6-8 (should fix): the deny-all probe of `readRendition` does not prove that it asks the
`AccessPolicy`.**

- Where: `packages/application/src/use-cases/access.test.ts:250-270` calls `getFileHints` first,
  which consults the policy, so `access.checks.length > 0` (line 472) already holds; under deny-all
  the hand-made token then fails in `ReadRendition` before any access check could matter. The probe
  passes even if `ReadRendition` never asked the policy.
- Fix: reset or record `access.checks` after `getFileHints` and assert that `readRendition` added a
  check; sign the token with `signRenditionToken` so it reaches the access check. Owner: no.

**M6-9 (should fix): every stream route is written twice (Fastify and the desktop fetch
transport).**

- Where: rendition response policy copied in `apps/server/src/transport/http/routes/rendition-routes.ts:24-36`
  and `apps/server/src/transport/fetch/fetch-stream-routes.ts:68-86` (UNSUPPORTED `max-age=300`,
  `x-fdash-rendition-size`, cache headers, HEAD); `pluginAsset`, `downloadJob` and the other cases of
  `fetch-stream-routes.ts` mirror `http/routes/*.ts`; only Range handling is shared.
- Why: a header change or a new stream route now touches the contract, the core-api handler and two
  transports; drift between the web and the desktop app is not tested.
- Fix: one transport-neutral stream answer per route (status, headers, body source) in
  `transport/shared/` with two thin renderers, or at least a parity test that runs every
  `STREAM_ROUTE_NAMES` route through both and compares status and headers. Record as B8 in
  m6-change-amplification.md. Owner: no.

**M6-10 (should fix): the rendition cache hit is asserted with wall-clock time.**

- Where: `apps/server/src/plugins/plugin-renditions.process.test.ts:139-140`
  (`expect(Date.now() - again).toBeLessThan(firstMs)`).
- Why: flaky under load (the heavy lock does not stop other machine load) and only indirect.
- Fix: assert the hit directly (no second plugin call, or the hint is `ready` before the read).
  Owner: no.

**M6-11 (should fix): STATUS "To confirm afterwards" is not up to date.**

- Where: `docs/progress/STATUS.md:17` says all rows up to C-129 were decided and moved, but C-124 to
  C-129 are still in the table (lines 21-26). C-127, C-135 and C-136 are marked decided and still
  listed. C-128 is superseded (C-131 built the viewer part, C-130 the probe). C-131 names
  `FrameConnection.edgeInDevicePixels` and `FrameHostDeps.renditionEdge`, which no longer exist
  (renamed by C-133). C-135's recommendation still says "amend ADR-0014 ... if the owner agrees",
  already done. C-130, C-132, C-133 and C-134 are accurate against the code and can be decided
  "Keep" under the delegation. ADR-0038 is `Proposed` (`docs/adr/0038-*.md:3`) with no row
  (AGENTS.md workflow 4). OQ-13 (`ctx.platform`, `open-questions.md:291-313`) waited for the desktop
  work, which shipped without it: record it as deferred past `desktop-v0.1.0`. Row 249 of STATUS
  has 2 cells in a 3-column table.
- Fix: move the decided rows to "Confirmed decisions", decide C-130 to C-134, close C-128, note the
  rename in C-131, add an ADR-0038 row, note OQ-13. Owner: only ADR-0038 acceptance.

**M6-12 (should fix): `docs/architecture.md` still has stale passages** (the trivially wrong lines
were fixed in this commit, see "Docs fixed in this review").

- Where: Renditions "Web" bullet (about lines 690-696) describes the code before the module
  (`useFileHints`, `hintItems`, `ListThumbnailsProvider`, device setting `thumbnails`; none exists
  now: `useThumbnails`, `renditionItems`, `ThumbnailsDecorator`, module setting `shown`); the
  packages table (about lines 260-274) has no `apps/desktop` row and its `apps/server` row says
  `main.ts` wires SQLite and the pools, now `composition/start-core.ts` (`startCore`); the process
  overview (around line 197-203) presents every process link as `MessageTransport` without the
  desktop exception (C-135). `docs/brief.md:408,1189` say the same; changing the brief needs the
  owner.
- Fix: rewrite the bullet, add the row, add the exception. Owner: yes for the brief lines only.

**M6-13 (should fix): AGENTS.md is incomplete for the new tooling.**

- Where: "Commands" omits `test:e2e:desktop`, `measure:plugin-memory`, `release:check-tag`,
  `release:notes`, `icons` and the `@fdash-app/desktop` scripts; line 147 omits the SDK entries
  `vite` and `page/*` and `apps/server`'s `core-host`; the layout omits `spikes/`, `tooling/desktop`
  and `tooling/release`; "Where things go" omits `docs/releasing.md` and `docs/plugins.md`.
- Fix: add them. Owner: no.

**M6-14 (should fix): `docs/releasing.md`'s repository-move checklist is incomplete.**

- Where: `docs/releasing.md:124-146` omits `apps/desktop/package.json` `homepage` (copied into the
  shipped app by `stage-desktop.mjs`) and the `ghcr.io/damesene/fdash` mention in
  `docs/architecture.md` "Build and delivery"; it mentions the CLA workflow's secrets, but `cla.yml`
  uses only `GITHUB_TOKEN`.
- Fix: add the two places, drop the CLA remark. Owner: no.

**M6-15 (should fix, owner decides): the unsigned macOS dmg may report "damaged" on Apple
Silicon instead of a bypassable warning.**

- Where: `apps/desktop/electron-builder.config.cjs:52` (`mac: { identity: null }`);
  `docs/releasing.md:127-128` says Gatekeeper "warns". Not tested (no macOS here).
- Fix: ad-hoc sign (`identity: "-"`) or document `xattr -dr com.apple.quarantine` in the release notes
  and README; check it with the workflow_dispatch dry run on a Mac. Owner: yes.

**M6-16 (should fix): `app-shell.tsx` is at the 300-line limit and the top co-change hub.**

- Where: `apps/web/src/ui/app-shell.tsx` 300 counted lines, changed in 9 of 69 non-merge commits
  since `m5-done` (thumbnails, pull to refresh, upload limits, inline rename, tabs, places drawer,
  Go home, input, accessibility); co-changes with `use-shell-context.ts` (284), `ui-kit/src/index.ts`
  and `layouts/shell-frame.tsx`; `packages/web-core/src/workspace/workspace.ts` 298. B5 (split the
  shell context, `places` out of `LayoutProps`) is only planned.
- Fix: do B5 before the next feature lands in the shell. Owner: no.

**M6-17 (should fix, owner decides scope): open M6 items without a decision to move them.**

- Where: m6-plan item 8 (web time to first listing, "optional"), item 18 B1 to B7 (planned), M5-19
  (`pnpm check` 140.1 s in this review, over the 2 minute budget of AGENTS.md "Commands").
- Fix: either do them or have the owner move them past `m6-done` with a decisions-log line (B1 to
  B7 and item 8 can reasonably follow 0.9; for M5-19 the budget or the machine needs a decision).
  Owner: yes.

### Nit

**M6-18:** `packages/application/src/use-cases/file-hints.ts:91-92` and
`packages/contracts/src/http/rendition-routes.ts:87` say hints never run plugin code or make a
rendition, but `#madeFacts` calls `renditions.render` for an item with `facts: true`. Fix the texts.

**M6-19:** duplicated constants: `MAX_FILE_HINTS = 200` in `file-hints.ts:38` and
`contracts/src/http/rendition-routes.ts:6`; the cache key literal `"webp|jpeg|png"` in
`packages/application/src/renditions/rendition-renderer.ts:61` next to `RENDITION_OUTPUT_FORMATS`
(line 22), so changing the list without the literal serves stale entries; the desktop window button
colours in `apps/desktop/src/main/main.ts:86-87` copy `theme.css` palette values. Derive or test
them.

**M6-20:** further real-time waits in new tests: `plugin-memory-recycling.process.test.ts:99` (300
ms, then "same pid"), `apps/web/src/modules/thumbnails/use-thumbnails.test.tsx:135,151` (negative
assertions after a 10 ms sleep), `apps/desktop/src/main/scheme-client.test.ts:89,95` (credit window
after a 50 ms sleep; passes trivially on a slow machine). Use fake timers or wait for a state.

**M6-21:** `tooling/architecture/src/ipc-boundary.test.ts` matches only `process.send` and
`process.on("message")`; Electron `parentPort`, port `postMessage`, `ipcMain`/`ipcRenderer` outside
the allowed desktop files are not caught. Extend the pattern and the allow-list so a new link
cannot bypass `ChannelPort`.

**M6-22:** `apps/desktop/src/main/main.ts:72-76` with `window-controls.ts:265-275` validate the
window-colour IPC payload by hand, not with a contract schema (AGENTS.md principle 6). Strict, not
exploitable; move it to `contracts/src/ipc`.

**M6-23:** G45: the domain's Windows device-name rule
(`packages/domain/src/name-rules.ts:26`, `com[1-9]|lpt[1-9]`) is narrower than the adapter's
(`packages/adapters-node/src/vfs/platform-names.ts:7`, `com[0-9¹²³]|lpt[0-9¹²³]`): `COM0`, `LPT0`
and `COM¹` pass the job's name scan and fail mid-copy on win32. Share one rule.

**M6-24:** `PUT /fs/upload` (`packages/application/src/use-cases/upload-file.ts:73-110`) does not
apply the root's name rules, while upload jobs do (`create-upload-job.ts:182`). The web app no
longer uses the route; apply `nameProblem` or retire it.

**M6-25:** built-in plugin manifests declare SDK ranges older than the SDK they bundle
(`plugins/checksum/manifest.json:5` `^0.1.0`, `plugins/pdf-viewer` and `plugins/text-viewer`
`^0.2.0`, while the PDF viewer uses `page.settings()` from 0.5). Works because the host offers every
line; contradicts docs/plugins.md. Raise with each plugin's next version.

**M6-26:** `docs/decisions-log.md:680` ("The desktop line gets no workflow job yet") was superseded
the same day without a later line saying so. Append one.

**M6-27:** `docs/progress/m6-plan.md` rows 16 to 18 have four cells in a three-column table.

### Later

**M6-28 (later, owner timing):** no Electron fuses in `apps/desktop/electron-builder.config.cjs`.
`RunAsNode` must stay on (Node-mode children, ADR-0006); `EnableNodeOptionsEnvironmentVariable` and
`EnableNodeCliInspectArguments` could go off once signing arrives, after a spike that the children
still start with their `--permission` flags.

**M6-29 (later):** the viewer frame protocol is a hotspot not in A1 to A6 or B1 to B7: commits
`d2ec1457`, `ef9c909c`, `b9593386`, `44e027db` each changed the same 8 to 9 files over four
packages (`frame-protocol.ts`, `frame-page.ts`, `web.ts`, `frame-host.ts`, `platform.ts`,
`use-frame-host.ts`, `frame-channel.ts`, `viewer-overlay.tsx`, `browser-platform.ts`). A table of
frame calls (schema and host handler in one place) would make a new call one entry. Record as a
B-item.

**M6-30 (later, owner):** the desktop app ships on Electron `46.0.0-beta.7`
(`apps/desktop/package.json`; decisions-log 2026-12-23). Say so in the draft notes; move to a stable
46.x when it exists.

**M6-31 (later, owner):** rendition tokens have no expiry by design
(`packages/application/src/renditions/rendition-token.ts:3-8`); access, size, mtime and plugin
version are rechecked at use (`read-rendition.ts:54-75`), but a leaked URL shows that file version's
preview until the server restarts. Accept and document, or add a coarse bucketed expiry that keeps
cache keys stable.

**M6-32 (later):** the "Found and not changed" list of `m6-performance.md` section 2 (every finished
job re-lists every folder on screen; `job.updated` carries the whole plan; all rows formatted per
listing change; per-keystroke server listing while a folder loads; jco compile per Wasm plugin
start) should go to the post-0.9 backlog in brief 16 or STATUS.

### Core benchmark suite (merged after the first pass)

`tooling/bench` (`pnpm bench:core`, docs/benchmarks.md, m6-performance.md section 4, ADR-0021
note). Checked: it imports only `@fdash-app/contracts`, zod and Node built-ins, never server code,
so it is the black box ADR-0021 asks for and runs a Rust core unchanged through `--command`; it
starts the core with the deployment variables or attaches with `--url`; the result file is
versioned (`fdash-bench/1`) and validated by `result-schema.ts`; it is not part of `pnpm check`,
and its smoke run is a process test (`tooling/*/src` was added to the process suite in
`tooling/architecture/src/test-suites.ts`); the package is `AGPL-3.0-or-later` and private;
AGENTS.md, architecture.md, testing.md and the decisions log describe it. The smoke test asserts
behaviour (every scenario ran, metrics present, comparison renders, test data removed). Its
synchronous calls (`execFileSync` for `getconf` and `git`) are tooling, outside the rule's scope.

**M6-33 (nit):** `tooling/bench/src/bench.process.test.ts:24-25` starts its core on the fixed port
18085, the only fixed port in the process suite: two process suites on one machine (another
worktree without the lock) collide. Let the core pick a free port (`--port 0` and read it back) or
find one first.

**M6-34 (nit):** the image is 308 MB against a 320 MB budget (`tooling/docker/check-image.sh:19`,
measured 284 MB on 2026-12-21; the renditions plugin with wasm-vips added most of the growth). The
next dependency bump may fail CI; re-measure and set the budget on purpose, or trim the vendored
codecs (the Squoosh fallback and wasm-vips are both shipped).

**M6-35 (later):** the Node baseline (m6-performance.md section 4) shows behaviour worth a backlog
entry: `limit` on `GET /fs/list` is not honoured (`list-large-first-page` returns all 17.3 MB, known:
brief 17 paging), PSS stays at 450 to 510 MiB after a 100,000-entry listing (brief 14 item 8,
memory proportional to activity), and 200 tiny copy jobs run at 5.4 jobs per second with 81.6 s of
core CPU. Record them with M6-32.

## Docs fixed in this review

- `docs/architecture.md`: heading "Current state (M6: hardening and release)" and the M6 sentence;
  "the SDK's, 0.5.0" (was 0.4.0); "API 5.6 `RootDto`" (was 5.5, `nameRules` is 5.6.0); `pnpm check`
  time 133 s instead of "about 15 s"; the desktop release line now has jobs.
- `docs/adr/0006-future-desktop-shell.md`: the ChannelPort links are decided (C-135), not "to
  confirm".
- `docs/progress/STATUS.md`: the "Current" line (M6 in review) and queue item 9 (the desktop jobs
  exist).
- `docs/progress/m6-plan.md`: item 14 (desktop jobs exist), item 15 (desktop version and artifact
  names done), item 18 (A1 to A6 done, B1 to B7 planned).

## Checked and found correct

- **Hard rules in the new code.** `getFileHints` and `readRendition` are in `createUseCases` with
  probes (see M6-8 for the weak one); both reach files through `AccessPolicy`, `readRendition` as
  the token's user. `fileHints` is `mutating: true`; `renditionContent` is a GET with a signed
  token. New contract schemas use no refinements or transforms (`pnpm check` JSON Schema test
  green). Device settings 5 to 7 and SQLite 5 to 6 follow the pre-v1 rule; the rendition cache index
  has its own version and is discarded on change. No new `node:*`, DOM or zod in domain or
  application; core-api stays transport-neutral; `startCore` lives in `apps/server/src/composition`
  and apps/desktop reaches apps/server only through `core-host` (`tooling/architecture/src/rules.ts:97`).
- **Jobs in processes, one writer, plan then execute.** Image decoding runs in the plugin host over
  `callWithStream`; source bytes go as `source.read` streams, never in JSON. The server reads at most
  8 KiB per probed file and 200 items per request. Cache files are written atomically by the server
  process only. No new user-folder mutation outside plans.
- **ADR-0021.** Desktop window and control messages are JSON text validated by zod on both ends;
  file bytes travel as 256 KiB `ByteChannel` frames with a credit window of 4; the Electron e2e test
  is black-box through page objects; no new path joined into strings as identity; stored formats
  stay JSON and SQLite.
- **Modules.** 12 modules in the registry, each with its `enabled` flag; `thumbnails` enters the
  shell through the generic `rowDecorations`; tabs, inline rename, places drawer and accessibility
  are core under ADR-0031; pull to refresh is a module. `module-leaks.test.ts` names no module.
- **Layout, input, styling, component API.** The input literals sit only in `layout-policy.ts`,
  `inline-rename.ts` and the allowed ui-kit primitives (A3); no added inline style other than custom
  properties, no raw `<button>`, `<dialog>` or `role="menu"`, Radix only in ui-kit; architecture
  tests green.
- **Tests.** No `.only`, `.skip`, `.todo` or `waitForTimeout` added; e2e only through page objects
  and on the page clock (`desktop-viewer-timeline` opts out on purpose and asserts no time); perf
  tests compare with a baseline from the same run (`listing-view`, `name-match`,
  `stream-transport`), absolute limits only where the brief gives them; removed tests went with
  removed behaviour; no `any`, `@ts-ignore` or unexplained suppression added; no sync calls in
  request or job code; changed production files within 300 lines.
- **CSP.** `APP_CSP` `default-src 'self'`, `script-src 'self'` without inline or eval, `object-src
  'none'`, `base-uri 'none'`, `frame-ancestors 'none'`; the one exception `style-src-elem
  'unsafe-inline'` is justified in the code; user content of active types is
  `application/octet-stream` with `sandbox`, `nosniff`, `CORP: same-origin`; plugin pages `sandbox
  allow-scripts` with `frame-ancestors 'self'`; the desktop fetch transport uses the same header
  sets; the e2e `csp` fixture is automatic for all specs.
- **Tokens.** `HmacUrlSigner` HMAC-SHA256 with a per-process key and `timingSafeEqual`; capability
  and rendition tokens are domain-separated (`v: 1` and `v: "r1"`); capability tokens expire and
  recheck plugin and access; rendition tokens bind path, user, size, mtime, plugin, version and
  bucket.
- **`--allow-worker`.** Granted only in `ForkPluginHostPool.#mayStartWorkers`
  (`fork-plugin-host-pool.ts:203-221`) for the built-in `renditions` id whose package digest
  (manifest and every js, mjs, cjs and wasm file under `dist/`) equals the startup digest; a manifest
  cannot obtain `wasm.threads`; task and plan sandboxes are hard-coded `allowWorkers: false`;
  `docs/plugins.md` and ADR-0034 describe it truthfully.
- **Uploads.** Content-Length over the limit refused before writing; chunked bodies cut at the limit;
  temporary file removed; refused bodies drained at most 1 MiB.
- **Desktop.** `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`; window opening
  denied (http(s) opened externally); `will-navigate` limited to `fdash://app/`; the preload exposes
  four calls; IPC senders checked with `isAppFrame`; the page takes the core port only from its own
  window and origin; mutating `fdash:` requests need `X-Fdash` and the `fdash://app` origin, so a
  sandboxed plugin page (`null` origin) is refused; static files stay inside their folder; no
  network listener; no auto-update.
- **Workflows.** `release.yml`: top-level `permissions: {}`, `contents: write` only in the draft jobs,
  `packages: write` only in `publish-image`, every action SHA-pinned, `persist-credentials: false`,
  the tag through `env`, strict SemVer tag check, git through `execFile`; Docker Hub secrets only as
  action inputs; `cla.yml` uses `pull_request_target` without checking out PR code.
- **Versions.** Root 0.9.0, apps/desktop 0.1.0, `API_VERSION` 5.6.0, contracts and plugin-sdk 0.5.0,
  `PLUGIN_API_VERSION` and WIT `fdash:plugin@0.5.0`, frame protocol 2, worker protocol 9,
  `job.updated` 7; other workspace packages private 0.0.0.
- **Licences (ADR-0030).** Every `package.json` carries its SPDX licence; contracts, plugin-sdk and
  the template are Apache-2.0 without AGPL dependencies; `licenses.test.ts` scans every folder
  generically. pdf.js licence files and the lucide licence are shipped with their plugins.
- **Docs.** Every ADR has a status and the index lists all; decisions-log entries since `m5-done`
  follow the format; the `data-testid` registry is enforced; no em dash in any changed file.

## Owner steps before tagging (docs/releasing.md, checked against `release.yml` and `tooling/release`)

1. Transfer `damesene/fdash` to the `fdash-app` organisation (or decide not to) and update
   `GHCR_IMAGE` (`release.yml:30`), About's `SOURCE_URL`, the package `repository` fields, the README
   image names and the places of M6-14.
2. Create `DOCKERHUB_USERNAME` and `DOCKERHUB_TOKEN`, the public Docker Hub repository
   `damson/fdash`; make the GHCR package public after the first publish.
3. Publish `@fdash-app/contracts` and then `@fdash-app/plugin-sdk` 0.5.0 to npm by hand (ADR-0035).
4. The clean-machine run of M6-4.
5. Tag `v0.9.0` on a commit with green CI, review and publish the draft; then `desktop-v0.1.0`
   (unsigned by design; see M6-15 for macOS).

## Checklist

| #   | Item                                                         | Result                                                                                                              |
| --- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| 1   | Acceptance criteria                                          | not met yet: M6-4 (owner's clean-machine run, after M6-2)                                                           |
| 2   | Hard constraints of brief 2, 4, 15                           | held; desktop links are the decided exception C-135 (M6-12 for the docs, M6-21 for the check)                       |
| 3   | dependency-cruiser                                           | clean                                                                                                               |
| 4   | Change scenarios                                             | not worse; Electron with an IPC client now exists behind `CoreClient`; M6-9 adds a second transport to keep in step |
| 5   | Tests test behaviour                                         | yes; M6-8, M6-10, M6-20                                                                                             |
| 6   | Security (brief 12)                                          | M6-5, M6-6, M6-7; nits M6-22 to M6-24; later M6-28, M6-31                                                           |
| 7   | No `any`, `@ts-ignore`, unexplained suppressions             | held                                                                                                                |
| 8   | UI tests through page objects, roles and documented test ids | held                                                                                                                |
| 9   | Documentation                                                | M6-2, M6-11 to M6-14, M6-26, M6-27; trivial lines fixed here                                                        |
| 10  | `MessageTransport` only, no file content in JSON             | held, with the decided desktop exception (C-135); no file bytes in JSON                                             |
| 11  | `AccessPolicy` and idempotency                               | held; probe weakness M6-8                                                                                           |
| 12  | Stored formats, JSON Schema, structured paths                | held (pre-v1 exception)                                                                                             |
| 13  | Process tests 10 times                                       | held: 10 of 10 runs green (113 tests); after the benchmark merge 114 of 114 once                                    |
| 14  | Rust option open                                             | held                                                                                                                |
| 15  | Scattering                                                   | M6-9, M6-16, M6-19, M6-29                                                                                           |
| 16  | No layout or input branches in components                    | held (`layout-selection.test.ts` green)                                                                             |

## Verdict

**Not ready for `m6-done`.** The code meets the hard rules, `pnpm check` is green and the security
posture of the new surfaces (CSP, tokens, uploads, the `--allow-worker` grant, the desktop window
and scheme, the release workflow) is sound. Before the tag: fix the four blockers (M6-1 desktop
build version, M6-2 README, M6-3 licence texts with the owner's LGPL decision, and the owner's
clean-machine run M6-4 after the README), and fix or have the owner move the should-fix findings
M6-5 to M6-17 (M6-5, M6-6, M6-8 and M6-10 are small code changes; M6-11 to M6-14 are docs; M6-15 and
M6-17 need the owner). Nits and later items may be recorded instead. After that, a short re-review
with `pnpm check`, `pnpm test:process` 10 times and the full Playwright suite in CI should close M6.

## Fix round (2026-12-23)

Owner decisions of 2026-12-23 applied in this round: desktop-v0.1.0 ships on Electron
46.0.0-beta.7 as a pre-release (M6-30); rendition tokens expire within 24 hours and the signing key
rotates daily (M6-31); the LGPL corresponding source is a link to upstream only (M6-3); m6-plan
item 8, B1 to B7 and M5-19 are done by a separate agent of the main session (M6-17).

| Finding | Status                      | What changed (evidence)                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------- | --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| M6-1    | fixed                       | `apps/web/vite.config.ts` writes `dist/build.json`; `release.yml` desktop job and docs/releasing.md set `VITE_FDASH_BUILD` to the root version; `stage-runtime.mjs` ends with `release check-stage --core-version` (image: `FDASH_VERSION`, desktop: root version), which fails on a mismatch (`tooling/release/src/staged-tree.ts`, 7 unit tests); the desktop e2e asserts no reload offer                                                                                                        |
| M6-2    | fixed                       | README: status 0.9.0 / desktop 0.1.0, "What it does", Images table, desktop section, quick start and `deploy/compose.yml` on `damson/fdash:0.9` with a GHCR line, "Building the image yourself", YAML `label` and `windowsNames`, the pre-v1 `*.old` rule as built; `deploy/verify.sh` replaces the new image name and fails if it could not                                                                                                                                                       |
| M6-3    | fixed                       | `LICENSE` and `THIRD-PARTY-NOTICES.md` staged into the image and the desktop app; web bundle and plugin pages get Vite's `THIRD-PARTY-LICENSES.md`; renditions ships LGPL-3.0, GPL-3.0, wasm-feature-detect and thumbhash texts; the LGPL source is the upstream v0.0.20 release and tag commit, stated as separate replaceable `.wasm` files; Electron and Chromium licence files are kept by electron-builder (`retainElectronLicenseFiles`); `check-stage` and `check-image.sh` check the texts |
| M6-4    | owner                       | the clean-machine run follows the rewritten README                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| M6-5    | fixed                       | `render-image.ts` applies the 24 MP cap to the EXIF thumbnail; a test with forged 65535x65535 headers (fails without the fix)                                                                                                                                                                                                                                                                                                                                                                      |
| M6-6    | fixed                       | `apps/desktop/src/main/permissions.ts`, `permission-policy.ts` (+ tests): only `clipboard-sanitized-write` for the main frame of `fdash://app/`; every other permission, device and `<webview>` denied                                                                                                                                                                                                                                                                                             |
| M6-7    | fixed                       | `ci.yml` and the setup action pinned to SHAs; `tooling/architecture/src/action-pins.test.ts` fails on a tag pin                                                                                                                                                                                                                                                                                                                                                                                    |
| M6-8    | fixed                       | the probe signs a valid token with `signRenditionToken` and skips `getFileHints`; mutating `ReadRendition` to skip the access check fails both probes                                                                                                                                                                                                                                                                                                                                              |
| M6-9    | not fixed (later)           | a shared stream route table for Fastify and the fetch transport is a refactor of both transports, not a fix; recorded as a B-item next to M6-29                                                                                                                                                                                                                                                                                                                                                    |
| M6-10   | fixed                       | `plugin-renditions.process.test.ts` spies on the cache: the second read is a cache read and stores nothing                                                                                                                                                                                                                                                                                                                                                                                         |
| M6-11   | fixed                       | STATUS: C-124 to C-136 moved to "Confirmed decisions" (C-128 superseded, C-131 rename noted, C-135 recommendation updated), C-137 (ADR-0038, owner acceptance), C-138 (contract changes of this round), C-139 (token expiry, owner); OQ-13 deferred past desktop-v0.1.0; the two-cell row fixed                                                                                                                                                                                                    |
| M6-12   | fixed                       | architecture.md: thumbnails module bullet, `apps/desktop` row, `startCore` in the `apps/server` row, desktop exception C-135 in "Processes", permissions, licence staging, token expiry. Owner: `docs/brief.md:408` and `:1189` still say every process link is a `MessageTransport`                                                                                                                                                                                                               |
| M6-13   | fixed                       | AGENTS.md: commands, SDK entries `vite` and `page/*`, `core-host`, tooling folders, `spikes/`, `docs/releasing.md`, `docs/plugins.md`, `THIRD-PARTY-NOTICES.md`                                                                                                                                                                                                                                                                                                                                    |
| M6-14   | fixed                       | docs/releasing.md: desktop `homepage`, architecture.md, the README places, a `grep` for `damesene` with the expected leftovers, the CLA remark dropped, the app id consequence                                                                                                                                                                                                                                                                                                                     |
| M6-15   | fixed, unverified           | `identity: "-"`, `hardenedRuntime: false`; right click Open, Open Anyway and `xattr` in README and docs/releasing.md. Not verifiable on Linux: check on a Mac before publishing                                                                                                                                                                                                                                                                                                                    |
| M6-16   | not fixed                   | B5 is not a small split (LayoutProps, both layouts and `useShellContext` change together); `app-shell.tsx` passes `max-lines`; B1 to B7 are with the separate agent                                                                                                                                                                                                                                                                                                                                |
| M6-17   | in progress, separate agent | item 8, B1 to B7, M5-19                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| M6-18   | fixed                       | doc texts of `file-hints.ts` and the contract                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| M6-19   | fixed                       | `RENDITION_OUTPUT_FORMATS.join("\|")`; `MAX_FILE_HINTS` and token constants compared by `shared-limits.test.ts`; title bar colours in `title-bar-colors.ts` compared with theme.css (`desktop-title-bar.test.ts`)                                                                                                                                                                                                                                                                                  |
| M6-20   | partly                      | the thumbnails test waits for states now; `plugin-memory-recycling.process.test.ts` (300 ms) and `scheme-client.test.ts` (50 ms) remain, recorded as later                                                                                                                                                                                                                                                                                                                                         |
| M6-21   | fixed                       | `ipc-boundary.test.ts` also catches `ipcMain`, `ipcRenderer`, `parentPort`, `utilityProcess` and `MessageChannelMain` outside the allowed desktop files (scans `.cts`)                                                                                                                                                                                                                                                                                                                             |
| M6-22   | fixed                       | `DesktopWindowControlsSchema` in `contracts/src/ipc/desktop-channel.ts`, used with `safeParse` (+ test)                                                                                                                                                                                                                                                                                                                                                                                            |
| M6-23   | fixed                       | domain `isWindowsDeviceName` (`COM0`, `LPT0`, superscripts) shared with `platformNameProblem`; unit and property tests                                                                                                                                                                                                                                                                                                                                                                             |
| M6-24   | fixed                       | `UploadFile` answers `INVALID_NAME` with `suggestedName` (+ test)                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| M6-25   | fixed                       | checksum 1.2.0, pdf-viewer and text-viewer 1.3.0 with `sdk: ^0.5.0`                                                                                                                                                                                                                                                                                                                                                                                                                                |
| M6-26   | fixed                       | a later decisions-log line marks the superseded one                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| M6-27   | fixed                       | rows 16 to 18 have three cells                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| M6-28   | later (owner timing)        | unchanged; listed under "Not yet" in architecture.md and releasing.md                                                                                                                                                                                                                                                                                                                                                                                                                              |
| M6-29   | later                       | unchanged, a B-item                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| M6-30   | decided (owner)             | pre-release on 46.0.0-beta.7; decisions-log, releasing.md                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| M6-31   | fixed (owner decision)      | token `r2` with expiry (six-hour step plus 18 hours), `RotatingUrlSigner` (daily key, previous key verifies), `max-age` of the token's remaining life, list and viewer renew a failed token; unit tests with an injected clock (`renditions.test.ts`, `rotating-url-signer.test.ts`, `use-thumbnails.test.tsx`, `rendition-store.test.ts`); ADR-0034 amendment. No e2e: the server's clock is real, `page.clock` cannot age a token                                                                |
| M6-32   | later                       | unchanged                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| M6-33   | fixed                       | the bench smoke test asks the OS for a free port                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| M6-34   | later                       | unchanged; the size is re-measured below                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| M6-35   | later                       | unchanged                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

Also in this round, from the coordinator's packaging findings of the first CI desktop dry run (run
51370655728):

- Windows packaging failed on dangling pnpm links in the staged tree: `release prune-links` removes
  them in `stage-runtime.mjs` and `check-stage` refuses any left (commit 950ef60d, merged to dev).
- The macOS job ended as cancelled without a runner; `macos-latest` is valid for this public
  repository and the workflow had no error (docs/releasing.md: re-run the job).
- One script, `tooling/desktop/package-desktop.mjs` (`package:local`), builds, stages and packages
  for CI and locally, with a 170 MB AppImage budget.
- `deploy/verify.sh` read the text viewer page at the fixed version 1.0.0 and failed with 404
  since the plugin's 1.1.0; it now reads the version from the manifest.

### Verification of the fix round

| Command                                                              | Result                                                                                                                                                     |
| -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `flock … pnpm check`                                                 | exit 0 in 219.6 s (over the 2 minute budget; M5-19 is with the separate agent)                                                                             |
| `flock … pnpm test:process`                                          | 18 files, 114 tests passed                                                                                                                                 |
| `flock … pnpm check:module-removal thumbnails`                       | exit 0                                                                                                                                                     |
| `pnpm --filter @fdash-app/desktop package:local --linux AppImage`    | staging removed 8 dangling links, `check-stage` passed with build id 0.9.0, AppImage 142.5 MB (budget 170 MB)                                              |
| `FDASH_DESKTOP_EXECUTABLE=… xvfb-run -a pnpm test:e2e:desktop`       | 1 passed against the packaged app, including "no reload offered" (M6-1)                                                                                    |
| `docker build --build-arg FDASH_VERSION=0.9.0` plus `check-image.sh` | build OK (the staging check passed), 308 MB (budget 320 MB), licence texts present, all image checks passed                                                |
| `FDASH_VERIFY_PORT=18084 deploy/verify.sh`                           | all 13 checks passed (run on 18085: 18084 was taken by another session's server at the time; the first run on 18084 found the stale plugin version, fixed) |
| `FDASH_E2E_PORT=18084 pnpm test:e2e`                                 | 411 passed (14.2 min)                                                                                                                                      |
| Not run                                                              | the Windows and macOS packaging (CI only), the macOS Gatekeeper behaviour (needs a Mac), `pnpm test:process` 10 times                                      |
