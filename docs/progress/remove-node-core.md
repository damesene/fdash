# Removing the Node core

Plan, 2026-12-24. Steps 0 to 10a are done and on `dev` (`86a3d77a`, 2026-12-25);
open is 10b. The text below is the plan as it was written, with marks where a step is done. The owner decided that fdash goes with the Rust core and that the Node core leaves
the repository before the first release; it stays in the git history (ADR-0021, last amendment). Paths, lines and counts are
those of commit `2257e918`. What was not checked is marked **(unverified)**.

"The Node core" is the TypeScript of the server, the job worker and everything only they use. Node itself stays: it runs the
plugin hosts and sandboxes, the build and the checks, and it is inside Electron.

## 1. In short

- About 77,700 lines of TypeScript go, tests included: five packages and two apps. The part of `apps/desktop` that ran the
  core goes too. `contracts`, `plugin-sdk`, `web-core`, `ui-kit`, `apps/web`, `plugins/` and `templates/plugin` import none of it.
- Only two parts that stay need code of it: `apps/plugin-host` (the link to its parent and the RPC peer of `adapters-node`)
  and `tooling/rust-codegen` (`domain`, for vectors).
- **Eleven groups of behaviour are proven today only by Node tests** (section 3.1). They are covered for the Rust core
  first, while the Node core still exists to check the new tests against. Nothing is deleted before that.
- Then the Rust core becomes the default everywhere, then the deletion, package by package, then the documents.
- The owner decided on 2026-12-24: no macOS desktop package in the first release, and the wording of the brief as in section 6
  (section 7).

## 2. What goes, stays and changes

| Part                                           | Verdict    | Reason, and what remains to be done                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ---------------------------------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `apps/server`                                  | goes       | `fdash-server` replaces it. Before: `src/dev/supervise.ts`, `supervisor.ts` and their test move to `tooling/dev/` (used by `pnpm dev` and Playwright)                                                                                                                                                                                                                                                                                                              |
| `apps/worker`                                  | goes       | `fdash-server --fdash-job=<id>` replaces it                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `apps/desktop/src/core`                        | goes       | The core in Electron's utility process, only for the Node core                                                                                                                                                                                                                                                                                                                                                                                                     |
| `apps/desktop` (rest)                          | changes    | `utility-core.ts`, `scheme-client.ts`, `shared/byte-channel.ts` and `test-fixtures/node-core.mjs` go with it. `chooseCore` has nothing to choose: `FDASH_DESKTOP_CORE` and `desktopCore` go, `FDASH_DESKTOP_CORE_EXECUTABLE` stays for development. No plugin runs on Electron then: the fuses in `electron-builder.config.cjs` are off for every package, `--node electron` of the conformance suite and what `withheld.ts` and the intruder do about Electron go |
| `packages/domain`                              | goes, last | Specification of the rules today; see 3.1 (1) and 3.3                                                                                                                                                                                                                                                                                                                                                                                                              |
| `packages/application`                         | goes       | `fdash-application`                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `packages/core-api`                            | goes       | `fdash-core-api`; its `wire` codecs too                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `packages/adapters-node`                       | goes       | `fdash-adapters` and `fdash-os`. Before: the plugin host's part and the test fixtures move                                                                                                                                                                                                                                                                                                                                                                         |
| `packages/job-runtime`                         | goes       | `fdash-job-runtime`                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `apps/plugin-host`                             | stays      | Gets its own copy of `runtime-peer`, the child's side of the link and their tests; after that it imports only `contracts`                                                                                                                                                                                                                                                                                                                                          |
| `packages/contracts`                           | stays      | Source of every wire format. The Rust types and tables are generated from it, also for the worker protocol and the desktop link, which no TypeScript uses any more. Knip will name exports without a user: keep only what the generator reads                                                                                                                                                                                                                      |
| `packages/plugin-sdk`, `testing`               | stays      | Imports only `contracts`; its test harness runs plugin code without a core                                                                                                                                                                                                                                                                                                                                                                                         |
| `packages/web-core`, `ui-kit`, `apps/web`      | stay       | Only texts change: `apps/web/vite.config.ts:155` names the CSP file of `apps/server`; `name-filter.vectors.ts` names `domain`                                                                                                                                                                                                                                                                                                                                      |
| `plugins/*`, `templates/plugin`                | stay       | Import only the SDK. Their rewrite and wasmtime are a separate piece of work (section 5)                                                                                                                                                                                                                                                                                                                                                                           |
| `tooling/rust-codegen`                         | changes    | `src/vectors/domain/` goes with `domain`; the contracts part stays                                                                                                                                                                                                                                                                                                                                                                                                 |
| `tooling/conformance`                          | changes    | From "both cores alike" to the black-box specification of the one core. `--core` and `--worker` go, `--command` stays                                                                                                                                                                                                                                                                                                                                              |
| `tooling/bench`                                | changes    | The Node cores and `--runtime tsc` go; the matrix stays, because the comparison of plugins as WebAssembly uses it (changed in step 7); `--command` and `--compare` stay, so two builds of the Rust core can be compared                                                                                                                                                                                                                                            |
| `tooling/startup`                              | changes    | `measure-startup.mjs` starts the Rust core; `measure-plugin-host-memory.mjs` loses its imports of `apps/server` and `application`; `compare-desktop.mjs` compares any two apps and stays                                                                                                                                                                                                                                                                           |
| `tooling/docker`, `release`, `desktop`, `rust` | change     | One shape of the staged tree: no `--rust-core`, no `NODE_ENTRIES`; `bundle-runtime.mjs` bundles the plugin host only                                                                                                                                                                                                                                                                                                                                               |
| `tooling/architecture`                         | changes    | Rules about removed packages go with them (3.4); the Rust rules stay                                                                                                                                                                                                                                                                                                                                                                                               |
| `spikes/electron/probes`                       | goes       | Two probes start `apps/server/dist`; the results are in ADR-0006                                                                                                                                                                                                                                                                                                                                                                                                   |
| `rust/`                                        | changes    | Test fixtures move in (section 4, step 4); `FDASH_WORKER_ENTRY` running a script with Node (`environment.rs`, `workers.rs`) goes. About 570 references to TypeScript files, nearly all in "Counterpart of" lines, point into the history                                                                                                                                                                                                                           |

Configuration that names removed packages: `tsconfig.json`, `package.json` (`build:e2e`, `dev`), `turbo.json`, `knip.json`,
`biome.json` (`domain`, `application`), `eslint.config.mjs` (synchronous calls, globs), `dependency-cruiser.config.mjs`
through `tooling/architecture/src/rules.ts`, `pnpm-lock.yaml`.

## 3. Tests

All test names of both sides were compared. The tests of `application`, `adapters-node`, `job-runtime`, `core-api` and of the
HTTP transport are translated in the Rust crates nearly one to one, and about 100 conformance cases and the whole
e2e suite run against the Rust core in CI. The gaps are elsewhere: in tests that start **a real server with real workers and
plugin processes**, in the **examples of the domain rules**, and in the **time limits**.

### 3.1 Covered today only by Node tests

**Covered since, on both cores, on Windows and Linux:** (5) and (6) by `intruder`, (7) by `plugin-isolation`, (8) by
`builtin-renditions`, (9) by `plugin-package`, `bundled-host` and `movie-organizer`, all in `tooling/conformance/src/cases/`.
(10) by the tests named `timing` in `rust/crates/{adapters,server}/tests` ([testing.md](../testing.md), "Timing tests"); their
limits come from a run of both cores on a quiet machine. Found at the deletions and covered too: a write that fails only when the file is
closed (`local_vfs/writing.rs`) and a cancel between two pages of a listing (`job-runtime/tests/executor/listing_pages.rs`).

Each new test runs against **both** cores before the Node core goes. A case that passes with Node and fails with Rust is a bug
found in time; that check is not possible later. "C" is `tooling/conformance`, "R" a test in the Rust crates.

|     | Behaviour, and where it is proven today                                                                                                                                                                                                                                                                    | What the Rust core has                                                                                                                                                                                                       | How it stays covered                                                                                                                                                                 |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | **Domain rules as readable examples**: 25 files with 176 tests in `packages/domain` (plan validator 25, paths 18, name rules 14, step intents 11, state machine 10, ...)                                                                                                                                   | About 6,600 vectors made by the TypeScript code, property tests, `limits.rs`, `step_intent.rs`. A failing vector says that something differs, not which rule                                                                 | R: translate all of them to `rust/crates/domain/tests/`, one file per file. **The largest piece**                                                                                    |
| 2   | **A disk that hangs or sleeps**: `job-hung-disk`, `job-sleeping-disk` (10 cases). With the Rust worker only by hand, never in CI                                                                                                                                                                           | Unit tests of the heartbeat, `awake_disk`, `watched_root`, `disk_faults`                                                                                                                                                     | C with an executable built with `disk-faults` into a target folder of its own, so that no other step can pick it up. The allow-list of `rust-disk-faults.test.ts` gets that one file |
| 3   | **Server or worker killed in the middle of a file job, then resume and retry**: `job-isolation` (8), `job-resume` (8 tests, more cases)                                                                                                                                                                    | The kill matrix inside the executor, with simulated ends; a controlled restart; killed cores and workers with plugins. The random kills of real processes that rust-plan.md section 8 names were not found in the repository | C: kill at the points of `job-resume`, held there by `disk-faults`; then random kills with a printed seed                                                                            |
| 4   | **Roots that overlap, links into the other root, hard links; invalid names asked about**: `overlapping-roots` (6), `invalid-names` (2)                                                                                                                                                                     | The parts, each alone                                                                                                                                                                                                        | C                                                                                                                                                                                    |
| 5   | **Limits of plugin processes**: `plugin-process-limits` (4): no network in a host and a sandbox although the manifest lists the site; the heap limit ends one plugin, not the server                                                                                                                       | The arguments are checked; a real denied write, a memory limit of the host (`plugin-hosts` in C). **No real process proves that the network is denied**                                                                      | C. Security relevant, so among the first                                                                                                                                             |
| 6   | **What a task's sandbox may read and write**: `plugin-tasks`, last two cases                                                                                                                                                                                                                               | A denied write in a host only                                                                                                                                                                                                | C. Security relevant                                                                                                                                                                 |
| 7   | **A hanging plugin beside a running job; a plugin disabled after three crashes**: `plugin-isolation` (2)                                                                                                                                                                                                   | The rule with a scripted host                                                                                                                                                                                                | C                                                                                                                                                                                    |
| 8   | **The built-in renditions plugin in its host**: `plugin-renditions` (4): threads only for the unchanged built-in package, the fallback to Squoosh, a file it cannot decode                                                                                                                                 | `trust.rs` for the rule, a small test plugin in C, e2e shows thumbnails                                                                                                                                                      | C with the built plugin                                                                                                                                                              |
| 9   | **Plugins as authors ship them**: `plugin-template` (packed SDK, built template, installed, run), `plugin-bundled-host` (JavaScript and WebAssembly from the bundle), `plugin-movie-organizer` (brief 8.11). No WebAssembly plugin runs through the Rust core with a real host                             | A WebAssembly start with a scripted launcher                                                                                                                                                                                 | C: install over HTTP, restart, run. This also covers the package routes (`/plugins/staged/...`, `pending`), which only one e2e spec uses                                             |
| 10  | **Time limits**: a listing of 10,000 entries through the provider and under 500 ms through HTTP, SQLite, 1 GiB through a binary stream at most 3 times slower than a bare pipe with a negative control (brief 15.2)                                                                                        | No test measures time                                                                                                                                                                                                        | `test:perf` starts a release build and measures over HTTP; the stream test is an ignored R test that this suite runs alone. Limits stay as they are                                  |
| 11  | **Smaller ones**: heartbeats while thousands of files are deleted and an immediate cancel among many small files (`file-calls`); offered capabilities follow the contract's list (`plugin-dependencies.test.ts`; Rust derives them, untested); file URLs, settings, forms and columns over HTTP (e2e only) | The code, partly unit tests                                                                                                                                                                                                  | R for the first three, C for the routes                                                                                                                                              |

### 3.2 What the comparison itself proved

Two implementations of one contract checked each other: conformance in four combinations of core and worker, mixed workers, vectors,
the bench. After the removal nothing contradicts a mistake that is made in the Rust core **and** in its test. What replaces it:
conformance as the specification (a rule visible from outside gets a case there), response validation in debug builds, which are
what CI runs the conformance and end-to-end tests against, the frozen vectors, the property tests. This loss is real and accepted with the decision.

### 3.3 Vectors and the stored state

| File                                                                                            | Made by                                              | After the removal                                                                                                                                                                                                                        |
| ----------------------------------------------------------------------------------------------- | ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `rust/vectors/contracts/`, `contract-functions.jsonl`, `json.jsonl`, `contracts/src/generated/` | `contracts` (zod) and V8                             | **Stay generated**, with the staleness test                                                                                                                                                                                              |
| `rust/vectors/domain/`: names, paths, plans, jobs, steps, transfers, plugins                    | `packages/domain`                                    | **Lose their source and become fixed files**, as generated from the last commit with `domain`. `GENERATED_FOLDERS` shrinks so that the generator neither checks nor deletes them                                                         |
| The `constants` in `plugins.jsonl`                                                              | `domain`, compared with `contracts`                  | Move to the contracts part and stay generated: error codes and limits must keep following `contracts`                                                                                                                                    |
| `name-filter.vectors.ts`, twice                                                                 | `domain` is the specification, `web-core` has a copy | The specification becomes `rust/vectors/name-filter.json`, which the Rust test reads. `web-core` keeps its copy and the architecture test compares them. It cannot live in `web-core`: `check:module-removal filter` deletes that folder |
| `rust/crates/adapters/tests/server/node_state.snap`                                             | `stored-state.test.ts` of `adapters-node`            | Fixed file while the formats stay. Until v1 formats may change without migrations; then the snapshot is written anew by Rust or dropped                                                                                                  |

**Done on 2026-12-24**, before the removal: `tooling/rust-codegen` imports only `contracts`; `rust/vectors/README.md` says which commit
made the fixed files, `rust/vectors/fixed.sha256` guards them, and `shared-values.jsonl` has the lists and limits of the contracts.

A rule that changes later contradicts fixed vectors. Then the commit removes exactly those lines and names the rule, and the
new rule has an example test (3.1, 1). Vectors are never regenerated from Rust: that would test the code against itself.

### 3.4 Tests that go, with the reason

- Behaviour only Node has: `synchronous-fs`, `slow-calls`, the switch and the slow-disk part of `file-calls` (ADR-0039),
  `fork-process-launcher`, `worker-exit-order`, `stream-transport.test`, turns of the event loop, Fastify's glue.
- Rules about removed code: `synchronous-calls.test.ts`, the package table of `rules.test.ts` for removed packages. The plugin host
  keeps the rule against synchronous calls through ESLint. `ipc-boundary.test.ts` stays for the plugin host and Electron;
  `licenses`, `max-lines`, `random-uuid`, `test-suites`, `runtime-bundles` lose the entries of removed packages.
- Tests of the in-memory fakes of `application`.
- `the node core starts a rust child and uses its link` (`node_parent.rs`). The same link from Electron stays in
  `desktop_app.rs`.

For every other test file the deleting commit's message or pull request has a list: file, its counterpart, "covered" or the new
test. A file without a counterpart stops the deletion. The name comparison was by reading names, not every assertion, so this
check per file is part of the work and not a formality.

### 3.5 `pnpm check` and CI

- `check:rust` fails without `cargo` (since 2026-12-24).
- The process suite shrinks to the plugin host and the bundles. Conformance is not in `pnpm check` today, so it would leave
  the local check without a real server. The step `conformance` (`pnpm check:conformance`) therefore runs it on the debug build when
  what the server is made of changed; the slow cases (disks, random kills, template) run in CI only.
  On the Windows workstation it takes about 60 s after the step `rust`.

## 4. Steps

Every step passes `pnpm check` and is a commit of its own or a few. Steps with the same number can run in parallel.

| Step | Content                                                                                                                                                                                                                                                                        | Depends on                   |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------- |
| 0    | Node-only work still open on `dev` and its branches is merged and ported, or dropped by name. The hash of the last commit with both cores is recorded (below)                                                                                                                  | squash of the Rust commits   |
| 1a   | Security and process gaps in conformance: 3.1 (5), (6), (7), (4), then (3) and (2)                                                                                                                                                                                             | 0                            |
| 1b   | Domain examples in Rust: 3.1 (1); independent of everything else and easy to split by file                                                                                                                                                                                     | 0                            |
| 1c   | Plugins as shipped and renditions: 3.1 (8), (9)                                                                                                                                                                                                                                | 0                            |
| 1d   | Time limits and the smaller ones: 3.1 (10), (11)                                                                                                                                                                                                                               | 0; stream test: `stdio-link` |
| 2    | **Done on 2026-12-24.** `tooling/dev/` with the supervisor. Rust becomes the default of `pnpm dev`, e2e, conformance, startup, bench and the preview; Node can still be chosen                                                                                                 | 0                            |
| 3    | The plugin host owns its peer and its side of the link                                                                                                                                                                                                                         | **`rust/stdio-link` merged** |
| 4    | Fixtures of `packages/adapters-node/test-fixtures` that Rust tests use move to `rust/crates/adapters/tests/fixtures/` (`echo-child`, `binary-peer`, `closing-peer`, `console-probe`, `oom-worker`, `permission-probe`)                                                         | **`rust/stdio-link` merged** |
| 5    | **Done on 2026-12-24.** Image, CI, release and desktop package build the Rust core only (section 5). The dry run on GitHub is still to come                                                                                                                                    | 2                            |
| 6    | **Done on 2026-12-24.** Delete `apps/desktop/src/core` and what belongs to it                                                                                                                                                                                                  | 5                            |
| 7    | **Done on 2026-12-25.** Delete `apps/server` and `apps/worker`                                                                                                                                                                                                                 | 1a to 1d, 5, 6               |
| 8    | **Done on 2026-12-25.** Delete `job-runtime`, then `adapters-node`, then `core-api`                                                                                                                                                                                            | 3, 4, 7                      |
| 9    | **Done on 2026-12-25.** Delete `application`, then `domain` (its vectors are fixed files already, 3.3)                                                                                                                                                                         | 1b, 8                        |
| 10a  | **Done on 2026-12-25.** AGENTS.md, architecture, testing, releasing and ADRs (section 6). Each deletion already removes the lines that would be false, so that the checks pass                                                                                                 | 9                            |
| 10b  | "Counterpart of" lines in Rust: one mechanical commit. A line that explains a difference stays, the bare pointer goes                                                                                                                                                          | 9                            |
| 10c  | **Done on 2026-12-25.** The brief, with the approved wording                                                                                                                                                                                                                   | the owner                    |
| 11   | **Done on 2026-12-25.** jco and `apps/plugin-host/src/wasm` with its tests: ADR-0042, decision 7, removes them once no core runs components in Node. The measurement of the three forms of the plugins needed them until then ([results](../benchmarks/plugins-2026-12-25.md)) | 9                            |

- **`rust/stdio-link`** replaces the link between the core and the plugin hosts by framing over stdin and stdout. On
  2026-12-24 the branch had no commits of its own. Steps 3 and 4 wait for it, because it rewrites the same files
  (`parent-transport.ts`, the peer programs of the link tests). The old channel in `apps/plugin-host` goes with it if nothing uses it:
  **the Node core still starts the same plugin host until step 7**, so the host keeps
  both ways, chosen by the core at the start, and step 7 removes the old one (decided). Without
  that, step 1 could not check the new plugin cases against the Node core. Steps 1a, 1b, 1c and 2 do not wait.
- **Steps 3 and 4 are done** (2026-12-24, `rust/plugin-host-link`). What later steps delete because of them:
  - Step 7, when the last core that forks a plugin host goes: `apps/plugin-host/src/link/fork/`, the call of `connectToForkingParent` in
    `link/parent-transport.ts` there, and `packages/contracts/src/ipc/framing.ts`; in the fixtures the half for `process.send` in `parent-link.mjs`, and
    `node-parent.mjs` with `link/node_parent.rs`, the test of the Node core's launcher.
  - Step 8, with `adapters-node`: `tooling/architecture/src/plugin-host-copies.test.ts`, which keeps the copies equal until then. In
    `tooling/rust/check.mjs` the entry of `adapters-node`.
- **The mark in the history.** "Stays in the git history" holds only if the commit is reachable. The Rust commits are squashed, so the
  removal is separate commits on top of `dev`, which is not rewritten. No tag: the hash of the last commit with both cores is
  recorded in ADR-0043 by the first commit that deletes a part of the Node core (step 6). `85ccad80`, the squashed Rust
  core, has both. Only `f62fd08c` on `backup/dev-before-final-squash` can generate the domain vectors.
- **Order inside 6 to 9** follows the imports: `desktop` uses `server`; `worker` uses `job-runtime`; that uses `adapters-node`; that uses
  `core-api/wire`; that uses `application` and `domain`.
- **Going back** is a revert of single commits until step 7. After it, both cores no longer change together, so the way back is the recorded commit.

### After the removal

Follow-ups that wait until only one core is left, so that they are built once:

- **Prove begun steps by their contents alone** (decided 2026-12-24 with OQ-16). When the source of a begun step is
  unchanged and the target has its kind and size, compare the contents whatever the time or `lookalike` says; equal means
  done. It closes the first two cases in the table of known limits in [file-jobs.md](../architecture/file-jobs.md), for a retry
  and a resume. Place: `remaining_of` (`resumed_step.rs`) and `finish_resumed` (`finish_resumed.rs`) in `fdash-job-runtime`. It
  touches the rules that protect the sources of a move, so the whole kill matrix must run again: the kill tests of
  `fdash-job-runtime` in memory and on real folders, and conformance with `--faults` on Windows and Linux.
- **End a job whose work is all done as done.** When the worker is killed after the very last file of a move on one device, the
  job stays `failed` although every file was moved, and Retry is refused with "Everything of this job was done; nothing is left to
  retry". No content is concerned, only the state shown (noticed 2026-12-24 with OQ-16).

## 5. The Rust core as the only one

**Image.** One `runtime` stage; `build` compiles `apps/plugin-host`, the web build and the plugins; `rust-build` as today. The base stays
`node:26-slim` (Node 26.15.1 today), because Node runs the plugin hosts and sandboxes, the health check and the checks of
`check-image.sh`. Measured on 2026-12-24 for amd64 (at `2257e918`):

| Part                                      | Size                                |
| ----------------------------------------- | ----------------------------------- |
| Whole image, compressed                   | 103.6 MB, of it `node:26-slim` 87.2 |
| `/app`, unpacked                          | 44.1 MB                             |
| of it `fdash-server`                      | 16.0 MB                             |
| of it the built-in plugins                | 12.3 MB                             |
| of it `apps/plugin-host`                  | 7.1 MB                              |
| of it the web build                       | 6.8 MB                              |
| The Node executable in the base, unpacked | 153.7 MB                            |

`check-image.sh` measures the unpacked size with `docker export`, the same way on every Docker version: 300 MB for amd64 on
2026-12-24, of it the base 256 MB. The base of arm64 is 22 MB larger, so each platform has a budget of its own (320 and 340 MB).

**Wasmtime and our plugins in Rust** are separate work the owner wants before the release. They would change what Node is needed for:
built-in plugins would no longer start it, JavaScript plugins still would. This plan assumes neither and blocks neither; only the
base image, 3.1 (8) and (9) and the plugin host's bundle would be looked at again. The rewrite should come after step 1c, so that the
new plugins have the same tests as the old ones.

| Where            | Change                                                                                                                                                                                                                                                       |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Compose example  | None in `deploy/compose.yml` (same image name, ports, volumes, variables). `deploy/verify.sh` builds the default stage and has to run once with it                                                                                                           |
| CI               | `conformance`: one combination instead of four, plus the `disk-faults` build. `e2e`: half the jobs. `startup`, `perf`, `docker` and the desktop start in `windows` need the executable: one build job per system hands it on, instead of a build in each job |
| CI, `docker`     | The release build without a cache took 4.5 minutes for amd64 in the dry run 51624092556, `cargo-about` included, so 15 minutes are enough                                                                                                                    |
| Release, image   | Each platform is built and checked on a GitHub runner of its own kind (`image.yml`, `ubuntu-24.04-arm`), no longer under QEMU. Proven by the dry run 51624092556 of 2026-12-24: 5 minutes for amd64, 4 for arm64                                             |
| Release, desktop | `desktop-build-rust` becomes `desktop-build`: `ubuntu-24.04` (glibc 2.34), `windows-latest`, 60 minutes, also for tags; `rust/**` triggers dry runs. Windows is `experimental` today; whether it stays so is for the release                                 |
| Desktop packages | Always the Rust core; `-rust` leaves the file names. Sizes and budgets: docs/releasing.md "Sizes"                                                                                                                                                            |
| `pnpm dev`       | The supervisor watches `rust/crates` and `packages/contracts`, builds with cargo and restarts only after a good build. `cargo` becomes a requirement for everybody (CONTRIBUTING.md)                                                                         |
| Preview          | `run-preview.sh` builds the default stage, so it follows by itself. Its TLS proxy runs `node` from the fdash image, which works while Node is in it                                                                                                          |
| Benchmarks       | The Node results stay in `docs/benchmarks/` as history. The baseline for regressions becomes a Rust result                                                                                                                                                   |
| Licences         | `THIRD-PARTY-LICENSES-RUST.md` is always part of the package. The npm texts are only those of the plugin host, the web build and the plugins: Fastify, pino, yaml and others go. `THIRD-PARTY-NOTICES.md`, ADR-0030 (list of packages)                       |
| Audit            | `pnpm audit` stays; `cargo-deny` already runs in the job `rust`                                                                                                                                                                                              |

## 6. Rules and documents

**AGENTS.md**

- Principles 1, 5, 6, 13, 15: name crates instead of packages; the worker is a mode of the executable.
- Layout: remove the seven parts, add `rust/crates/*` and `tooling/dev`. Allowed imports: remove seven rows and the rules about
  `core-api/wire`, `adapters-node/server` and `server/core-host`; `apps/plugin-host` may import `contracts` only. The rule
  for crates points to `RUST_CRATES`.
- Commands: `bench:core` without `--runtime tsc`, `check:rust` as a part of the gate, `pnpm dev`.
- Conventions: ports live in `rust/crates/application/src/ports/`; the exceptions for synchronous calls go.
- "Rust core" becomes the main section: "the TypeScript code and its tests are the specification" is replaced by "the tests, the
  conformance suite and the documents are the specification". The first line of a file says what it is for, no counterpart.

**Architecture documents.** `rust-composition.md`, `rust-file-jobs.md` and `rust-transport.md` are merged into the topic files
(`file-jobs.md`, `packages.md`, `desktop.md`, `plugin-hosts.md`, `stored-state.md`), which describe the Node core today. Also
`docs/architecture.md`, `testing.md`, `benchmarks.md`, `releasing.md`, README, CONTRIBUTING, `review-checklist.md`
(item 14 "the Rust option stays open" has served its purpose; its content about neutral formats stays).

**ADRs.** An accepted ADR is not rewritten. [ADR-0043](../adr/0043-the-core-is-written-in-rust.md) records the decision and the state after the removal. It:

- supersedes ADR-0039 (synchronous calls in the Node worker) and ADR-0008 (the route layer on Fastify; the contract-driven table stays);
- amends ADR-0001 (language, runtime, libraries), 0005 and 0007 (names of packages), 0006 (reason for Electron, with ADR-0041), 0009 (`tsc`
  only for the plugin host and tools), 0014 (link over stdin and stdout, written by `rust/stdio-link`), 0030 (list of packages);
- ends ADR-0040: it lists differences from a core that no longer exists. Proposed: accept it as it is, as the record of why Rust behaves so,
  and move the rules that stay (heartbeat, limits of the JSON reader, HTTP of plugins) to the topic files.

**Found later (2026-12-24), for step 10a, and done there.** A search for names of the removed parts found these as well; the documents were
not read in full.

| Document                                                                                                | What becomes false                                                                                                                                                                    |
| ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ADR-0002                                                                                                | `child_process.fork`, `ForkProcessLauncher`, the fork IPC and its probes; "`spawn` with a custom pipe protocol: more code with no gain" contradicts the new link. Amended by ADR-0043 |
| ADR-0003                                                                                                | The probe and the measurement name `fork-process-launcher.test.ts` and `ForkPluginHostPool`                                                                                           |
| ADR-0004                                                                                                | `core-api/src/wire/path-dto.ts`, `adapters-node`, `LocalVfsProvider`; the race it accepts, which Rust closes (ADR-0040, 3)                                                            |
| ADR-0011, 0012, 0015 to 0018, 0025, 0026, 0033, 0034, 0037                                              | Names of packages, adapters, files and tests only                                                                                                                                     |
| ADR-0041                                                                                                | Point 1 and "`spawn` with an `ipc` entry", if `rust/stdio-link` changes the desktop link too **(unverified)**                                                                         |
| `folder-downloads.md`, `mounted-roots.md`, `plugin-commands.md`, `plugin-lifecycle.md`, `renditions.md` | Names of packages and adapters; `plugin-lifecycle.md` also `apps/server/src/dev/supervise.ts`                                                                                         |
| `releasing.md`, `THIRD-PARTY-NOTICES.md`                                                                | macOS: the dmg job, its signing and bundle id; the row of Electron                                                                                                                    |
| `windows-support.md`, `milestones.md`                                                                   | History: the audit and its findings are about files of the Node core. Mark them as such                                                                                               |
| `HANDOFF.md`, `STATUS.md`                                                                               | Next work on the Node core, the check of the dmg                                                                                                                                      |
| `rust-plan.md`, `rust-desktop.md`                                                                       | "its TypeScript code and tests are the specification", "While both cores exist". Mark them as finished plans                                                                          |
| `rust/vectors/README.md`                                                                                | Read once against the final state                                                                                                                                                     |
| `spikes/electron/README.md`                                                                             | Describes the two probes that section 2 deletes                                                                                                                                       |
| Comments in `tooling/wit-codegen`, `wit-rust-guest`, `wasm-test-plugin`                                 | "CI has no Rust", false already today (the READMEs are corrected)                                                                                                                     |

ADRs in which only names are old are not edited one by one. Proposed instead, one sentence in `docs/adr/README.md` at the removal:
"ADRs from before ADR-0043 name packages, files and tests of the Node core; `domain`, `application`, `core-api`, `adapters-node` and
`job-runtime` are today the crates `fdash-domain`, `fdash-application`, `fdash-core-api`, `fdash-adapters` and `fdash-job-runtime`."

**The brief** is not changed here. Proposed wording, for the owner's approval; lines of `docs/brief.md` as in `a0f6e3c3`
(on the branch `backup/dev-before-final-squash`):

| Line               | Today                                                                        | Proposed                                                                                                                                                                                                  |
| ------------------ | ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 34                 | last entry of the change history                                             | Add: "2026-12-24: the core is written in Rust; the Node core left the repository (ADR-0021, ADR-0043): 1, 2, 3, 4, 5.3, 7, 9, 10, 13, 14, 15."                                                            |
| 53                 | "TypeScript everywhere: Node.js + Fastify backend, ..."                      | "Core in Rust (one executable for server and job workers), web client and plugins in TypeScript (React + Vite), SQLite, one monorepo with pnpm and cargo."                                                |
| 95                 | "... no Node built-ins, no DOM, no React, no zod."                           | "Domain and application contain no framework, no I/O and no async runtime. In the web client the model (`web-core`) contains no React and no DOM."                                                        |
| 100                | Storage formats "belong to `adapters-node`"                                  | "belong to the adapters (`fdash-adapters`)". And: "The Rust types of the wire formats are generated from the zod schemas."                                                                                |
| 115                | Language: TypeScript                                                         | "Rust for the core, TypeScript `strict` for the web client, plugins, contracts and tooling. Small and fast processes; one language for everything a plugin author or the UI touches."                     |
| 116                | Runtime: Node.js, current LTS                                                | "None for the core. Node.js, current LTS, for plugin hosts and sandboxes (its permission model) and for the build."                                                                                       |
| 118                | zod                                                                          | "zod in `contracts`; the core validates with tables generated from it."                                                                                                                                   |
| 119                | Fastify + `@fastify/websocket` + own route layer                             | "axum on hyper with an own contract-driven route layer (generated route table)"                                                                                                                           |
| 121, 785, 798, 801 | Node's built-in `node:sqlite`; Drizzle; `better-sqlite3`; zod-validated rows | "SQLite through `rusqlite` with its bundled SQLite; hand-written SQL behind repositories in `fdash-adapters`, rows validated when read; migrations as numbered SQL applied at startup."                   |
| 122, 418           | `child_process.fork` IPC, two extra pipes                                    | "Own framing for JSON messages and binary streams." The exact text comes with `rust/stdio-link`                                                                                                           |
| 123                | JSON-RPC "over the IPC channel (`vscode-jsonrpc` or ...)"                    | "JSON-RPC 2.0 over the same link (own implementation)"; the rest stays                                                                                                                                    |
| 125                | pino                                                                         | "Own JSON logger (JSON lines to stdout)"                                                                                                                                                                  |
| 133                | Vitest, memfs, fast-check, ...                                               | Add "cargo test, proptest, insta for the core; a black-box conformance suite over HTTP and WebSocket"; remove memfs                                                                                       |
| 134 to 136         | Biome, ESLint, Knip, dependency-cruiser                                      | Add "rustfmt, clippy, cargo-deny and an architecture test of the crates for the core"                                                                                                                     |
| 137                | `tsc -b` for packages and Node apps                                          | "cargo (core), `tsc -b` and one bundle (plugin host), Vite (web)"                                                                                                                                         |
| 138, 1090, 1093    | `node:<LTS>-slim`                                                            | "stays the base, because Node runs the plugin hosts; the core is compiled in a stage of the build on the same Debian"                                                                                     |
| 149 to 159         | Layout: `apps/server`, `apps/worker`, `packages/domain` ...                  | Remove the seven lines; add "`rust/crates/`: `json`, `domain`, `contracts` (generated types), `application`, `core-api`, `os` (all `unsafe` code), `adapters`, `job-runtime`, `server` (the executable)"  |
| 179 to 190         | Allowed imports                                                              | Remove `domain`, `application`, `core-api`, `adapters-node`, `job-runtime`, `apps/server`, `apps/worker`; `apps/plugin-host`: "`contracts`". Add a table of the crates, equal to `RUST_CRATES`            |
| 196 to 200         | Entries `testing`, `server`, `wire`; mapping in `core-api`                   | The same rules with crate names; the parts about package entries go                                                                                                                                       |
| 314, 1177          | Ports are TypeScript interfaces in `application/src/ports/`                  | "Ports are Rust traits in `rust/crates/application/src/ports/`. The signatures below are written in TypeScript and show the meaning"; examples `LocalVfs`, `SqliteJobRepository`, `ChildProcessLauncher`  |
| 388, 394           | "Fastify transport (thin)", "fork + IPC", "fork + JSON-RPC"                  | "HTTP transport (thin)", "process + link", "process + JSON-RPC"                                                                                                                                           |
| 403                | the pool in `adapters-node` starts `apps/worker/dist/main.js`                | "The `WorkerPool` adapter starts its own executable as a worker (`--fdash-job=<id>`)". "The server never imports `job-runtime`" goes: both are one executable, a crate rule keeps the server's code apart |
| 405, 408           | "the fork IPC channel in the Node adapter"; `process.send`                   | "its link closes"; "An architecture test forbids links outside the transport adapters"                                                                                                                    |
| 690, 1040, 1176    | "validated with zod" at runtime, response included                           | "validated against the contracts"; "responses are validated in debug builds, tests and with `FDASH_VALIDATE_RESPONSES=1`" (ADR-0040, 7)                                                                   |
| 778                | `defineVersionedFormat` in `adapters-node`, zod                              | "one mechanism in `fdash-adapters`"                                                                                                                                                                       |
| 1094               | "Electron builds: Linux, macOS, Windows (experimental)"                      | "Electron builds: Linux and Windows (experimental); macOS is out of scope for now" (section 7)                                                                                                            |
| 1100               | Electron "because ... the core runs there unchanged"                         | "Electron for its windows. JavaScript plugins run on a Node of their own that the app brings. The core is a child process of the app without an open port (ADR-0041)."                                    |
| 1104               | The desktop app reuses `domain`, `application`, ...                          | "The desktop application uses the same executable, the plugin system, `contracts`, `web-core`, `ui-kit` and most of `apps/web`."                                                                          |
| 1109               | `apps/server` separates bootstrap and transport                              | "The core's composition and its transports are separate: HTTP and WebSocket for the server, the app's link for the desktop (`fdash-server desktop`)."                                                     |
| 1111               | "`node:path` functions"                                                      | "names are joined only inside the adapters, relative to open directories"                                                                                                                                 |
| 1126, 1242         | `child_process.fork`; utility processes or fork                              | "The core starts them with the Node it is given: the image's, or the one the desktop app brings." 1242 is answered and goes                                                                               |
| 1140, 1143         | Commands                                                                     | `pnpm check` adds "cargo fmt, clippy, cargo test"; `pnpm dev`: "core (rebuilt by cargo) and web dev server"                                                                                               |
| 1149 to 1155       | Test layers `domain`, `application`, `adapters-node`, `jobs`, `processes`    | Same content with crate names; "fast-check" is "proptest"; "jobs" and "processes": "in the crates and in the conformance suite"                                                                           |
| 1173 to 1178       | TypeScript rules                                                             | Keep for TypeScript; add "No `unwrap`, `panic!` or panicking indexing outside tests; `unsafe` only in `fdash-os`"                                                                                         |
| 1188, 1189         | Biome blocks imports in `domain` and `application`; `process.send`           | "`RUST_CRATES` and clippy's `disallowed_methods` do this for the core"; `process.send` stays forbidden in the plugin host                                                                                 |
| 1236               | Backlog: "black-box API tests against the HTTP and WebSocket contracts"      | Done (conformance suite): remove                                                                                                                                                                          |

Lines that stay although they name Node: 475, 643, 645 (plugin code runs in Node processes), 1124, 1125, 1243.

## 7. For the owner

| Question                                                                                                                                                                   | Recommendation                                                                                                                                                   | Blocks   |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| **The macOS desktop package.** Only the Node core ran there, and the Rust core supports Linux and Windows. Brief line 1094, the README and the release workflow name macOS | **Decided 2026-12-24: dropped for the first release**, no dmg job, README without macOS. macOS users have the web app. Later it needs a macOS part of `fdash-os` | step 5   |
| **The wording of the brief** (section 6)                                                                                                                                   | **Approved 2026-12-24 as a whole**; it goes in as the last step                                                                                                  | step 10c |

## 8. Risks

| Risk                                                     | Answer                                                                                |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| A test vanishes with its package and nobody notices      | The list per deleted file (3.4); gaps closed before step 7                            |
| New process tests find faults of the Rust core late      | Steps 1a and 1c come first and run against both cores                                 |
| arm64 image takes too long or fails                      | Settled: native runners, dry run 51624092556                                          |
| Work on `dev` goes on in the Node core                   | From step 0 on a change of the core is made in Rust only                              |
| CI gets slower, because more jobs need the executable    | One build per system, cache by `Cargo.lock`; the matrix halves in e2e and conformance |
| Two large changes at once (link, plugins to WebAssembly) | Only steps 3 and 4 touch the link; the plugin rewrite after 1c                        |
