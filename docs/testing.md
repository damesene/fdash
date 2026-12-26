# Testing UI

Goal: end-to-end and component tests survive refactoring of components and even a change of the UI
framework, as long as the UI stays a web UI. Owner decision of 2026-12-19 (brief 15.2 and 15.3).

## Selector rules

1. Find elements in this order:
   1. by accessibility role and accessible name (`getByRole`, `getByLabel`);
   2. by `data-testid`, only where an element has no meaningful role or name (a panel, a file row,
      the tab strip, the "+ New tab" page).
2. Forbidden: CSS classes, DOM structure (nesting, child order, `nth`), XPath, internal component
   names, and visible text that is not the element's accessible name (`getByText`, `getByTitle`,
   `getByPlaceholder`, `getByAltText`, `hasText` filters, `querySelector`, walking the DOM with
   `children` or `parentElement`). ESLint enforces this (`eslint.config.mjs`:
   `eslint-plugin-playwright` rules plus `no-restricted-syntax`).
3. `data-testid` values are part of the UI contract: kebab-case names by meaning, not appearance
   (`file-panel-left`, not `blue-box`). Every value is listed below. Changing or removing one requires
   updating this file in the same commit; `tooling/architecture/src/testids.test.ts` fails when code
   and this list disagree. Values are string literals, never built at runtime (lint-enforced), so
   the check sees all of them.
4. Tests run with the UI language fixed to English, so accessible names do not depend on
   translations. v1 ships English only; if more locales are added, tests for them check only that
   translations exist, not behaviour.
5. End-to-end specs talk only to page objects (`e2e/pages/`): every selector and interaction lives
   there, specs never call `getBy*` or `locator` (lint-enforced). When the UI changes, only page
   objects change. Component tests (Testing Library) query by role, label or documented
   `data-testid` directly; the component is their page.
6. When a test cannot find an element by role, that is most likely an accessibility bug: fix the
   accessibility (role, label, name), do not add a `data-testid` by reflex.

## Test suites

Vitest tests are split by what they need, defined once in `tooling/architecture/src/test-suites.ts`
and run as Vitest projects (`pnpm test:<suite>`). CI runs them on Linux and once more on Windows
(see "CI" and docs/progress/windows-support.md). A test that cannot run on Windows because the
behaviour it checks is POSIX-only by design is skipped there with `skipIf(process.platform ===
"win32")`, its reason in a comment and its row in windows-support.md "Tests skipped on
Windows"; never to hide a failure.

| Suite        | What it covers                                                         | Needs                       |
| ------------ | ---------------------------------------------------------------------- | --------------------------- |
| `unit`       | contracts, web-core, plugin-sdk, the rules of the repository           | nothing                     |
| `web`        | apps/web and ui-kit in a simulated DOM                                 | happy-dom                   |
| `node`       | plugin host, desktop main process and plugins in one process           | temp dirs                   |
| `process`    | files named `*.process.test.ts`: real plugin host processes            | `tsc -b` first              |
| `perf`       | tests with a time limit, serially (see "Timing tests")                 | `tsc -b`, cargo             |
| startup      | `pnpm measure:startup`: cold starts of a core as it ships (see below)  | builds, Chromium            |
| conformance  | `pnpm test:conformance`: the core as a black box (see below)           | `tsc -b`, as `rust-plugins` |
| bench        | `pnpm bench:core`: the core benchmark ([benchmarks.md](benchmarks.md)) | `tsc -b` first              |
| `rust`       | `pnpm check:rust`: the crates of the core (see "Rust workspace")       | `tsc -b`, cargo             |
| rust-plugins | `pnpm test:rust-plugins`: plugins in Rust in the core (see below)      | Rust for WebAssembly, clang |
| image        | `tooling/docker/check-image.sh <image>`: the built Docker image        | Docker, an image            |

The `unit`, `web` and `node` suites run without per-file isolation (`isolate: false`): the files
of one Vitest worker share modules and the simulated DOM, which saves most of the import and DOM
setup time. A test file must therefore leave nothing behind: mocks, stubbed globals and environment
variables are restored by the config, and `tooling/architecture/src/shared-environment-guard.ts`
restores timers and storage and fails a file that leaves rendered elements in the document (call
`cleanup` from Testing Library after each test). The `process` suite keeps isolation.

The `process` suite starts the built plugin host (`dist/main.js`, as production does), so it needs `tsc -b`.

`test-suites.test.ts` fails when a test file (under `apps`, `packages`, `plugins`, `templates` or
`tooling`) belongs to no suite or to two, when a perf file is outside the perf run's globs
(`PERF_INCLUDE`), when a test that starts a long-lived process (a plugin host) is not named
`*.process.test.ts`, when a test runs a short command that ends within the call (`execFileSync`,
`spawnSync`) outside the node and process suites, or when a unit test of a pure package imports I/O. A
new package adds its folder to the right suite. End-to-end tests are independent of each other, so
CI shards them per test (`--shard`); locally they run with one worker because they share a server.

The number of Vitest workers follows the machine (`tooling/architecture/src/test-workers.ts`): three
quarters of its hardware threads, at least 3 and at most 8. Set `FDASH_TEST_WORKERS` to run fewer
while another heavy run shares the machine. Timing tests always run one file at a time.

## CI

`.github/workflows/ci.yml` runs on every push to `dev`, `main` and `ci/<name>`, for pull requests, and by hand. Its last job, `CI`,
is the single required check. What a run does is decided in `tooling/ci`, with tests, not in the workflow.

**What runs.** The job `Plan` compares the content of the commit with what passed before:

| Jobs                                                                                                                        | They run                                                                |
| --------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Format, lint, architecture, unused code, types, the suites `unit`, `web` and `node` on both systems, audits of all packages | always: they are quick, or an advisory appears without a change here    |
| Rust, plugins in Rust, conformance and the `process` suite, killed jobs, timing, startup, end-to-end, desktop app, image    | unless the same part passed before with the same content (`GATED_JOBS`) |
| Build the core (Linux, Windows)                                                                                             | when a job that uses the core runs on that system                       |

"The same content" is a hash over **every file of the commit** except the areas that the job is known not to depend on
(`areas.ts`: documents, the web app, the browser tests, the desktop app, the conformance suite). So the toolchain, the lock files,
the workflows, the tooling and also a new folder that nobody thought of count for every job, and lead to a full run. The
image of the runner with its version counts too. A path goes into an area only when nothing that ignores the area reads it.

**Records.** The last step of a job writes a record, an entry of GitHub's cache named `passed-<part>-<hash>-<image>`; it runs
only when every step before it passed. A record of any branch of the repository counts on every other, because the name holds the content. One
of a pull request never does: its workflow could have been changed. When GitHub does not answer, everything runs. GitHub
deletes entries that nobody restored for seven days, and records are only listed, so each part runs again at least once a week.

**Full runs.** On `main` and when started by hand (`gh workflow run ci.yml --ref dev`) no record counts and the core, the
plugins and the image are built from nothing. Only tools and packages with a fixed version come from caches there (pnpm's store,
Chromium, cargo-deny).

**The verdict.** `verdict.ts` fails the run when a needed job failed, was cancelled or skipped, when a part was left out without a
record, and for a job that `gated-jobs.ts` does not know. `workflow.test.ts` compares the workflow with these tables.

**The core is built once** for each system (`tooling/conformance/src/build-core.ts`): the debug build, the worker with bad
disks and the plugins in Rust. The others take the files (`.github/actions/core`), and with `FDASH_BUILT=1` the scripts that
otherwise build them only check that they are there. The same content on the same image is not built again.

To add a job: a row in `gated-jobs.ts`, the job in `ci.yml` with `record-pass` as its last step, and its name in the list of the job `ci`.

### Caches of CI

GitHub keeps 10 GB for the repository and deletes what was not used for the longest time. A branch reads its own entries and those of
`main`; a pull request also those of its base, and what it writes nobody else can read.

| Entry                                           | Size                                                     | New one                                               |
| ----------------------------------------------- | -------------------------------------------------------- | ----------------------------------------------------- |
| `crates-core`, `-lints`, `-tests` (each system) | 0.29, 0.15 and 0.34 GB (measured on Windows, 2026-12-25) | with `rust/Cargo.lock`, `Cargo.toml` or the toolchain |
| `crates-timing` (Linux), `-release` (Windows)   | 0.33 GB (as above), not measured yet                     | the same                                              |
| `core-<system>`, `release-core-Linux`           | about 0.03 GB each                                       | with every content of the core, and each image        |
| BuildKit's layers of the image                  | about 1.2 GB, written by `dev` only                      | parts of it with every change of the image            |
| pnpm's store, Chromium                          | 0.15 GB for each system, 0.12 GB                         | with their lock file or version                       |
| `passed-*`                                      | under 1 kB                                               | with every pass                                       |

Of cargo's folder only the crates of others are kept (`.github/actions/rust-save`). Ours would compile again anyway, because cargo goes by the times of
files and a checkout makes all of them new, and with their test programs they made the former cache 3.2 GB, which took up to two minutes to
unpack in every job. A lost entry costs time and never a wrong answer. `dev` and `main` together need about 5 GB for the crates at most, so the rest
stays for the image and what is built from each content; of those the oldest go first.

## Rust workspace

`pnpm check:rust` (`tooling/rust/check.mjs`, the step `rust` of `pnpm check`) runs `cargo fmt --check`,
clippy with every warning as an error, `cargo test`, and `fdash-application` alone (without tokio's
runtime). After a pass it stores a hash of its inputs and answers at once until one changes. Without
cargo it fails and says how to get it. CI runs it on Linux and Windows with `--always`,
the lints (`--part lints`) beside the tests (`--part tests`), which compile nothing in common. The rules
that need no compiler are in `tooling/architecture/src/rust-workspace.ts` and run in the unit suite.

A module of the core (`rust/modules/<name>/`, ADR-0056) has its tests in its own crate, so `cargo test -p fdash-<name>` runs all of them but the
conformance cases. Its routes are tested through the real dispatcher with `module_api`, and one test runs `route_problems` over them
(`fdash-core-api`, feature `testing`): each needs a request that works, and is refused under a deny-all policy. Its layers are proven by
`rust-layers.test.ts`; the domains of the other crates by `rust-domains.test.ts`, whose list of wrong imports may only get shorter.

Unit tests stand in the file they test, in `#[cfg(test)] mod tests`. What the
TypeScript code answers is in `rust/vectors/`, one JSON list per line, and Rust tests replay it. The vectors of the
contracts are generated (`pnpm gen:rust-contracts`), and a test fails when they are stale; for a thorough run,
`pnpm gen:rust-contracts 2000` makes many more values per schema, to be generated again without the number before
committing. The vectors of the domain, the name filter's list and `node_state.snap` are fixed: they say what the Node core,
removed since, answered, and `fixed-files.test.ts` holds their checksums. `rust/vectors/README.md` says where they came from and what to do
when a rule changes on purpose. Never edit a vector by hand.

A vector says that something differs, not which rule broke. The rules of the domain therefore stand as
examples in `rust/crates/domain/tests/examples/`, one file for each part of the domain; properties are in `tests/properties/`, limits of very many items in `tests/limits.rs`. A new rule gets
an example, not only a vector.

The tests of the process link (`rust/crates/adapters/tests/link/`) run real children: the Node programs of
`rust/crates/adapters/tests/fixtures/` from their sources, today's plugin host and a Rust peer. They need `node` in the path
and the output of `pnpm exec tsc -b`, so the step `rust` of `pnpm check` waits for the type build. A test that starts built Node code
calls `assert_built` (`tests/support/node_build.rs`) first, which says when the build is missing, older than its sources or has type
errors. That code counts as an input of `pnpm check:rust` (`NODE_INPUTS` in `tooling/rust/check.mjs`).

The job workers of a conformance case with a bad disk (one that hangs, sleeps, refuses calls with an error, stores something else than what is written, is another device or holds the worker at a
rename) are an executable of their own with the cargo feature `disk-faults` (`adapters/src/vfs/disk_faults.rs`). It gets
its parameters in `FDASH_TEST_DISK`; without the feature it refuses them and the test fails. The suite builds it into
`rust/target/disk-faults`, so no release or other test finds it (`rust-disk-faults.test.ts` guards the feature), and
names it with `FDASH_WORKER_ENTRY`.

## Plugins in Rust

`pnpm test:rust-plugins [plugin...]` (`tooling/rust-plugins/check.mjs`) checks the built-in plugins in Rust: format,
clippy and tests of their crates and of `packages/fdash-plugin-sdk`, then it builds them and the core and runs
`tooling/rust-plugins/tests/**/*.component.ts`. Without names it checks all of them. It needs the Rust of `plugins/rust-toolchain.toml`, which rustup installs by itself, and
for `renditions` clang 16 or newer (`apt install clang llvm` on Debian 13 and Ubuntu 24.04, or `node tooling/rust-plugins/build-plugins.mjs --fetch-clang`).
`pnpm check` does not run it: run it after a change of a plugin in Rust, its SDK or the WebAssembly host. CI has the job
"Plugins in Rust".

The tests run a component as it is built, in the debug executable of the core: `componentPlugin(id)` compiles it as the
server does, starts the plugin's process and is a `PluginModule`, so whatever tests a JavaScript plugin takes it too.
`<plugin>.component.ts` holds the tests of the first form of each plugin in JavaScript, unchanged; `zip/` and `renditions/` those of
its parts, which run in Node as plain WebAssembly modules that only the tests use (`parts-module.ts`, the crate
`tooling/rust-plugins/parts`: JSON in and out). The others cover files that change or fail, damaged ones, several calls at
once and little memory. What the JavaScript form made of damaged archives and pictures was recorded before it was removed,
with the archives and pictures themselves (`tests/recorded`), and the plugins must answer the same. A recorded answer is
changed only together with a deliberate change of what the plugin does. The commit names that change, and its review reads
the difference between the old answer and the new one. `builtin.component.ts` compares the handshake of every plugin
with its manifest.

## Fingerprints of the APIs

`packages/contracts/api/` holds what others depend on in readable files, and `fingerprints.test.ts` of
`tooling/api-guard` (unit suite) compares them with the sources (ADR-0048):

| Folder               | What its files say                                                                                                                                                                                                         |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `api/plugin/<line>/` | The plugin API (`PLUGIN_API_VERSION`): the WIT, the entry of a JavaScript plugin, the manifest, the messages and calls of pages with their limits, capabilities, the keys of when clauses, the theme names a page gets     |
| `api/http/<line>/`   | The HTTP and WebSocket API (`API_VERSION`): routes with their requests and answers, the error body with its codes, the messages of a client, the events with their versions, the values of the user data (`/me/data/:key`) |

A line is the versions compatible with each other (`0.6`, `6`) and has one file per version. A change of shape fails
the test with what changed, whether it is breaking or an addition, the version it needs and the command. Texts
(comments, descriptions) are no part of the shape, and types may be renamed.

- **After a change on purpose** raise the version if the message asks for it, run `pnpm api:update` and commit the file.
- **The check checks itself.** `every-change.test.ts` changes the committed files in many places, one at a time (a
  field gone, a new value, another default, an unknown keyword, ...), and fails when one is not reported.
- **Breaking or not** depends on who sends the value: a new required field breaks those who send it, a new value of
  a list breaks those who receive it. For a type of the WIT the functions that use it say who sends it (`wit-shape.ts`); one
  that goes both ways may only gain optional fields, and one that `bytes` uses (`error-code`) may not change within a line. What the check does not know to be safe is breaking. An event whose own version
  (`WS_PAYLOAD_VERSIONS`) rises is an addition, as an older client then loads its state again.
- **Released versions.** `released` in a file names the first release that has the version; the update refuses to
  change it from then on, and compares with the last released file. `pnpm api:update --release <tag>` sets it before a
  tag (docs/releasing.md) and keeps the WebAssembly test plugin beside the file (`0.6.0.wasm`).
- **Components of supported versions.** `plugin-versions.conformance.ts` runs every kept component, and for a version
  without a release the current one. After a change of the WIT or of the test plugin, build it again
  (`tooling/wasm-test-plugin/build.sh`) and commit `plugin.wasm` with `plugin.wasm.json`: `kept-components.test.ts` fails until then.
- **After an upgrade of zod or TypeScript** the same API may be written in another way. Where the check knows both ways,
  nothing fails. Where it reports a difference it has no rule for, run
  `pnpm api:update --notation`, which writes the last released files anew and keeps their mark, and read the diff before
  the commit: it must show another way to say the same. The command refuses as soon as a rule finds a change. That is the proof there is, as far as the
  rules go: when a rule sees a change and none was made, let `schema-reader.ts` write the new notation in the old way.
- **To drop a version of the plugin API** delete its folder and its entry in `PLUGIN_API_VERSIONS`, nothing else: a
  test fails while the two disagree. Whatever else is kept for one version belongs into its folder, as its component does. The HTTP API serves only its newest line, so its old folder goes when the
  major version rises.

Not in the fingerprint: the functions of the SDK, its page stylesheet and its test harness. A plugin has its own copy
of them, so an fdash cannot break them; they count with the version of the SDK package.

## Conformance suite

`pnpm test:conformance` runs the cases of `tooling/conformance/src/cases/` against a core it starts, only over
HTTP and WebSocket. It is the specification of what is visible from outside: a rule seen there gets a case. It builds
`fdash-server` and the built-in plugins that the chosen cases start first, and needs the output of `tsc -b`. A plugin
`<id>` is started only by `builtin-<id>.conformance.ts`, so `pnpm test:conformance intruder` builds none and the whole suite
needs what they need ("Plugins in Rust": `renditions` needs clang).

`pnpm check` runs the suite in its step `conformance` (`pnpm check:conformance` alone), without the plugin made from the
template, which takes minutes (`--without-template`). The step answers at once while nothing the server is made of changed since its last pass. CI
runs every case.

`--node <executable>` runs the plugins on another Node than the suite: for a new version of
Node, or the oldest one allowed, which CI does too.

`--packaged <resources folder>` takes `fdash-server` and the Node of a packaged desktop app
(`apps/desktop/release/linux-unpacked/resources`), with the plugins of the suite. The dry runs of the release workflow run the
intruder that way.

Files or, after `--`, Vitest options may follow. A case file is named `*.conformance.ts`, so no other suite runs
it, and calls `useTestedCore()` (`harness/core.ts`): one fresh core for the file, with a writable root `media`
and, when the case asks for them, more variables, settings of `fdash.yaml`, a small web app or the plugins of the
suite: `tooling/conformance/plugins/` holds small plugins without a build step (mounts and operations, commands
and tasks, a download format, renditions, worker threads, a movie organizer) that can also crash, hang or grow.
`shipped` runs the core from an application folder with only its bundles, as in a release, so a plugin's process may
read no more than there; `prepare` changes a copy of the plugins or adds files before the core starts. `harness/requests.ts` sends requests as
the web app does, or exactly as given where `fetch` would change them; `harness/events.ts` is a client of the
event stream that checks every message against the contract; `harness/undo-records.ts` reads what a job keeps for a later undo from the
database, the one exception to "only over HTTP and WebSocket", until a route shows it; `harness/plugins.ts` runs plugin commands.
`harness/operations.ts` starts a job with any operations: the plugin `plans` asks for a plan in a form and
proposes it, because the routes of the core make only one kind of plan each.

What the cases prove about real plugin processes:

| Cases                                                 | What they prove                                                                                                                                                                                          |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `intruder`                                            | A hostile plugin cannot read, write, connect, start or signal anything outside, in a host and a sandbox; one of WebAssembly gets no WASI, no path outside of the roots and no more memory than its limit |
| `plugin-tasks`                                        | A task's report, plan and question; one that crashes fails alone, one that hangs ends when cancelled (both kinds); one a page started                                                                    |
| `plugin-isolation`                                    | A hanging plugin holds nothing up; three crashes disable one (JavaScript and WebAssembly)                                                                                                                |
| `plugin-unfinished-change`                            | A plugin whose last change is not finished does not run and takes no other one before a restart                                                                                                          |
| `builtin-archive-zip`                                 | The zip plugin as it ships: an archive in an archive, read whole, in part and copied out by a job; unpacked; a wrong CRC leaves no file                                                                  |
| `builtin-renditions`                                  | The renditions plugin as it ships; worker threads for no plugin, whatever it is called                                                                                                                   |
| `plugin-package`                                      | The template with the packed SDK, built as an author does, installed over the API, run and removed                                                                                                       |
| `bundled-host`                                        | A JavaScript plugin in the shipped bundle of the plugin host, and a WebAssembly one beside it                                                                                                            |
| `plugin-host-functions`                               | The store by prefix, the log, a file read only in part                                                                                                                                                   |
| `plugin-changes`                                      | A small package installed, replaced and removed, each at the restart, and each cancelled                                                                                                                 |
| `plugin-repositories`, `plugin-repositories-failures` | A plugin repository on this machine: install, update, another version, data of another source; 404, nobody there, broken lists, a wrong size or checksum, a killed download                              |
| `movie-organizer`                                     | The reference scenario of the brief (8.11): settings, a task over HTTP, plan, preview, deselection, job                                                                                                  |
| `text-scans`                                          | Lines found by number and place, and a text searched and counted, in a file of many steps, in an archive, through a link and after it grew; tokens of the right kind only; no job and no process left    |
| `plugin-pages`                                        | A page's files, reading one file with a token, refused tokens; the columns a plugin computes                                                                                                             |

A new way out of a plugin's process goes into `plugins/intruder/probes.js`; the first case of `intruder` runs every probe
without limits, so one that never works fails there. `plugin-package` needs pnpm's store or the registry.

A case never imports the code of the core.

### Every part of the API has a case

A run of all cases, also without the template, notes what they really used and fails with the parts of the API that none
did: a route that answered with success, an event a case waited for, a message of a client, a function that a plugin
called in fdash or fdash in a plugin (ADR-0048). A run of chosen cases notes nothing. So a new route, event or function of
the WIT needs a case, without exceptions. The plugins of
the suite say what they call through `harness/recorded-plugin.js`, which stands before their own code.

What the notes prove, and no more: some request to the route was answered with a status from 200 to 299; an event of the
type reached a case that waited for it; a client sent a message of the type, whatever the server made of it; a function was called by or
in a plugin in **JavaScript** and ended without an error. Whether a case looks at the answer is up to its review. Components are not
noted. For them `wasm-tasks` has the WebAssembly test plugin call every function that fdash offers and compares its list with the
WIT, so a new one fails there too. What fdash calls in a component is covered by the test plugin (`lifecycle`, `commands`,
`tasks`) and the built-in ones (`vfs`, `operations`, `renditions`); no component computes `columns`, a known gap.

The calls and messages of a plugin's page need a browser: `e2e/desktop-page-api.spec.ts` has a case for each, from a page in
its sandboxed frame to the server and back. Its tables (`e2e/page-api/`) name every one by type, so `tsc -b`, and with it
`pnpm check`, fails without a case for a new one; the cases themselves run with the end-to-end tests.

### Killed jobs and bad disks

`pnpm test:conformance --faults` runs the cases of `src/fault-cases/` instead: job workers whose disk
hangs, sleeps, is slow in one call or refuses with an error (full, read-only, held), and servers and workers that are really killed in the middle of a file job, which then is
resumed or retried. They need a second executable, so CI runs them in a job of their own, on Linux and Windows, as it does the suite itself.

- `useTestedCore({ workerDisk: true })` runs the workers from a folder of the test, where each reads at its start
  what its disk does (`core().disk`, `harness/worker-disk.ts`). The server is the usual one and knows nothing of
  it. The worker is an executable of its own with the cargo feature
  `disk-faults`, which the command builds into `rust/target/disk-faults` (`src/rust-executables.ts`, the only place
  that may).
- `disk.holdAt(point)` holds the worker before or after the rename of a file, or at its nth file call. The test then
  kills it, or its server and it, so a kill comes at a known step and never after a time. A cleanup worker, which
  a start of the server runs beside the jobs, is never held at a call.
- `killed-retries.conformance.ts` kills the worker of copies and moves before and after chosen files and expects that a
  retry with `ask` or `rename` ends like an undisturbed run: no second number, no second question.
- `killed-edits.conformance.ts` kills the worker of two edits of files (ADR-0049) at every single file call, and its server at every
  fifth. Each file is then the whole old or the whole new one, and the job goes on to the end without a warning.
- `killed-undo-records.conformance.ts` kills moves on one disk and between two, resumes or retries them, and expects a record of every
  file for a later undo (ADR-0055).
- `random-kills.conformance.ts` draws jobs (copy or move, policy, devices, files that are there already) and kills
  them up to three times at random file calls. Whatever happened, no original is lost or overwritten against
  the policy and no partial file stays. The name of each case has the seed: `FDASH_TEST_SEED=<seed>` repeats a run,
  with `-- -t "round 7"` one round alone. The number of rounds is fixed, and with it the time.

## End-to-end tests in parallel

The specs of one run share a server and its folders, so a run has one worker. `pnpm test:e2e:parallel`
builds once and runs the suite as Playwright shards side by side, each with its own port, server and
folders under `.test-tmp/e2e/<port>` (`e2e/fixtures/run-folders.ts`); `FDASH_E2E_PARTS` sets how many
(by default half the hardware threads, at most 6). It passes only when every part passed. New specs
take their folders from `run-folders.ts`, never a fixed path in `.test-tmp`.

The server of a run knows one plugin repository, `PLUGIN_REPOSITORY` of `run-folders.ts` (this machine, the server's port plus 10,000),
through `FDASH_TEST_PLUGIN_REPOSITORY`. The specs of plugin repositories serve it themselves (`RepositoryServer`); nobody else does, so
no test asks a server on the internet.

Both commands build the core with cargo first (CI: see "CI"). On Linux run the suite as a normal user: root may
write to the folders the specs make read-only, so the jobs that should fail succeed.

## Type-aware lint

`pnpm lint:eslint` (`tooling/check/run-eslint.mjs`) lints the repository in two processes side by
side, each with a 3 GB heap: the web side (`WEB_SIDE`) and everything else, so a new folder is always
linted. typescript-eslint's project service keeps the TypeScript program of every project it has
opened (29 of them) and reads referenced packages from their sources, so one process for everything
held 3.0 GB live on 2026-12-23 and any growth ran it out of memory. The two hold 1.5 and 1.9 GB and
take 20 s instead of about 32 s (16-thread workstation). When a part reaches its limit, split it
again; do not raise the limit. `disableSourceOfProjectReferenceRedirect` (declarations instead of
sources) was measured and is worse: the contracts' zod types written out in declarations cost more
than their sources (3.2 GB).

## Tests on Windows

`pnpm check` runs on Windows as on Linux. Where the systems differ, the Linux expectations stay as they
are and Windows gets its own:

- Names Windows cannot store: Rust tests that need such a file on disk are `#[cfg(unix)]`; that fdash refuses the
  name is tested on Windows.
- Symlinks are off in tests on Windows for now (owner decision 2026-12-23), because
  creating one needs Developer Mode or an administrator.
- Processes: never `pgrep`, `/proc` or a negative pid in a test that also runs on Windows; `fdash-os` finds and ends them.
- Start `pnpm` through `tooling/check/pnpm-command.mjs`, other tools through Node: on Windows their
  commands are scripts that `spawn` cannot start without a shell.
- The end-to-end suite runs there too: names Windows cannot store come from
  `e2e/fixtures/special-names.ts`, and a folder is made unwritable with `setWritable`
  (`e2e/fixtures/folder-access.ts`), never `chmod`.
- An administrator's Git Bash hands its programs the backup privilege, which ignores access lists, so
  tests of an unreadable folder fail there: use PowerShell or a shell that is not elevated. With it fdash also
  reads a file that another program shares with nobody; a locked one is refused all the same (`held_files.rs`).
- Compare repository paths through `repoPath` (`tooling/architecture/src/repo-path.ts`).
- A test that scans many files of the repository reads them with `readSources`
  (`tooling/architecture/src/read-sources.ts`), never one after another: the first read of a file on
  Windows waits about 6 ms, over 10 s for all of them.

## One folder mounted twice

`overlapping-roots.conformance.ts` runs jobs on two roots that show the same files. One root inside
the other works everywhere. Two separate mounts, where the kernel refuses to rename across, need
root to make, so that variant runs only with `FDASH_TEST_MOUNTED_ROOTS=<folder>:<folder>`, in a
container started with `--cap-add SYS_ADMIN`:

```sh
mkdir -p .test-tmp/mounted /mnt/one /mnt/two   # as root
mount --bind .test-tmp/mounted /mnt/one && mount --bind .test-tmp/mounted /mnt/two
FDASH_TEST_MOUNTED_ROOTS=/mnt/one:/mnt/two pnpm test:conformance overlapping-roots   # as the test user
```

The same cases run over an overlay mount and its upper folder, which show one file with two numbers,
with `FDASH_TEST_OVERLAY_ROOTS=<upper>:<overlay>`. The upper folder must not be on an overlay itself (a
container's own disk is one), so use a tmpfs (`docker run --tmpfs /ovl`):

```sh
mkdir -p /ovl/lower /ovl/upper /ovl/work /mnt/merged   # as root
mount -t overlay overlay -o lowerdir=/ovl/lower,upperdir=/ovl/upper,workdir=/ovl/work /mnt/merged
chown node:node /ovl/upper /mnt/merged
FDASH_TEST_OVERLAY_ROOTS=/ovl/upper:/mnt/merged pnpm test:conformance overlapping-roots
```

The same variable takes a mergerfs pool and its first disk (`/disk1:/pool`, create policy `epmfs`).

The executor's tests run the same everywhere on in-memory roots (`InMemoryVfs`), also with views that have other
file numbers or none.

## Test fakes

In-memory fakes and fixtures of web-core live in its `testing` entry (`@fdash-app/web-core/testing`,
`packages/web-core/src/testing/`), which web-core's own tests, its feature modules' tests and
apps/web tests import. A test builds a `BrowseContext` (or a wider command context) only with
`fakeBrowseContext(overrides)` and names just the fields it works with, so a new field of the
context gets its default in one place; `tooling/architecture/src/browse-context-fixtures.test.ts`
fails on a context built by hand in a test.

## Described screens

A screen that a plugin describes (ADR-0050, [Described screens](architecture/described-screens.md)) is tested at each layer:

| Test                                                          | What it proves                                                                                                                                                 |
| ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/plugin-sdk/src/screen/samples.test.ts`              | The sample screens answer the messages in `packages/contracts/screens/sessions/` with exactly these updates; `-u` writes them                                  |
| `tooling/architecture/src/screen-vectors.test.ts`             | web-core does with updates, keys and clicks what `user-interface/` and `decisions/` beside them say                                                            |
| `packages/web-core/src/screens/screen-client.test.ts`         | Opening, trying again after a crash or a refused message, reconnects, what cannot be drawn, closing                                                            |
| `packages/web-core/src/screens/table-hands.test.ts`           | What a table tells beside the shared cases: cut pastes, long texts, a table that went                                                                          |
| `packages/plugin-sdk/src/screen/details.test.ts`              | Details of one record after another, lost texts, calls that are asked again                                                                                    |
| `tooling/screen-preview/src/typed-for-one-record.test.ts`     | The SDK and web-core together: with random steps and delays no letter typed goes into another record, is refused or is lost unsaid                             |
| `tooling/screen-preview/src/typing-on-a-slow-line.test.ts`    | The same at the speed of people, with 0 to 1,000 ms each way: a search, rows moved and then typed, rows selected and several fields filled                     |
| `apps/web/src/ui/screens/screen-drawing.test.tsx`             | Focus, dialogs, notices and an error while drawing                                                                                                             |
| `tooling/conformance/src/cases/plugin-screens.conformance.ts` | A session over HTTP and WebSocket with a plugin in JavaScript and one in WebAssembly                                                                           |
| `e2e/desktop-described-screens.spec.ts`, `mobile-...`         | The drawing, with the plugin of `tooling/sample-screens`                                                                                                       |
| `packages/web-core/src/screens/screen-hand-over.test.ts`      | A session goes on in another window with what was typed; one that is busy or not reached stays                                                                 |
| `e2e/desktop-plugin-window.spec.ts`                           | A plugin's tab in a window of its own: a plan, a job and its question there, the way back, closing, loading again                                              |
| `e2e/desktop-plugin-window-changes.spec.ts`                   | The same windows when the plugin is updated, switched off or removed, and without a connection; with copies of the test plugins (`fixtures/installed-copy.ts`) |
| `e2e/desktop-described-screens-typing.spec.ts`                | Typing in a browser with a fast and a slow connection, by keys, by Tab and as a password manager fills; closing the tab and loading again                      |

`tooling/sample-screens` holds the screens to look at a change with; `pnpm preview:screens tooling/sample-screens/src/samples.preview.ts` shows them without a core.
A rule that every user interface has to keep gets a case in `user-interface/` or `decisions/`, not only a test in TypeScript.

## Plugin contract tests

The plugin SDK's contract (brief 8.11, 8.12, 14.1 item 9; m5-plan item 20) is proven by these
tests, all without network access:

| Test                                                                                    | What it proves                                                                                                                                                                                                                                                                                          |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tooling/conformance/src/cases/movie-organizer.conformance.ts`                          | The movie organizer (brief 8.11): a fake plugin scans in a sandbox of a real worker, reads its settings, looks movies up with `http.fetch` at a loopback fake database, returns a plan and a report; the preview, a deselection and the job follow                                                      |
| `tooling/conformance/src/cases/mounts.conformance.ts`, `folder-download.conformance.ts` | A fake archive plugin (brief 8.12): browse, copy out, unpack and pack through the real plugin host and worker                                                                                                                                                                                           |
| `tooling/conformance/src/cases/plugin-package.conformance.ts`                           | The published SDK and the plugin template (m5-plan item 22, ADR-0035): `pnpm pack` of contracts and SDK, the template copied out and installed from the tarballs offline, type-checked, tested, built and packed; the `.fdplug` staged, confirmed and applied and its command run in a real plugin host |
| `tooling/rust-plugins/tests/builtin.component.ts`                                       | Every built-in plugin with server code, as it is built, in the core's executable against a fake host: the handshake matches its manifest in every run context and for both deployments, activation touches no host import                                                                               |
| `rust/crates/adapters/src/plugins/builtin_manifests.rs`                                 | Every built-in manifest loads; every command's when clauses read no deployment key and show the command alike for `host: "server"` and `host: "desktop"`                                                                                                                                                |

`host: "desktop"` exists only as a when clause key so far: the plugin runtime interface (WIT
`host-hello`) carries no platform, so the runtime test can only prove that a plugin answers both
deployments alike (open question OQ-13).

## Timing tests

Tests that assert a time limit are named
`*.perf.test.ts`. `pnpm test` runs them after all other tests, one file at a time
(`vitest.perf.config.ts`), so they measure fdash and not the load of parallel test files. Never
loosen a limit to make such a test pass. Large read-only fixtures (folders of 10,000 and 100,000 empty files) are
built once under `.test-tmp/fixtures/` (`empty_files.rs`) and reused by later runs; delete the folder to rebuild them.

The timing tests of the core stand in modules or files named `timing` and are `#[ignore]`d, so
`cargo test` skips them. `tooling/rust/perf.mjs`, the second part of `pnpm test:perf`, runs them one at
a time in the cargo profile `timing` (the release build without its slow link step) and shows the
measured values. Where it can be, a limit is relative to the plain way in the same run (a bare pipe of the kind a link has, the
folder read with the standard library), and the reason of its number stands beside it, with the values of a quiet machine
(2026-12-25) and of a copy made slower on purpose. Like `pnpm check:rust` it answers at once while no Rust input changed, unless it gets
`--always` (CI), and fails without cargo.

## Startup measurement

Brief 14 item 9 asks for startup to be measured from M6 onwards so regressions are visible.
`pnpm measure:startup` (`tooling/startup/measure-startup.mjs`, CI job "Startup time") starts the
release build of the core, which it makes first, 5 times
(or as many as its argument says), each with a fresh configuration folder as on
a first start, and takes the median of:

| Measure                                                                      | Budget  | Measured                                                                |
| ---------------------------------------------------------------------------- | ------- | ----------------------------------------------------------------------- |
| Spawn to `GET /api/v1/health` answering 200                                  | 2000 ms | 530 ms (2026-12-21, 3-core dev machine)                                 |
| Spawn to the first complete listing of 10,000 entries                        | 2500 ms | 750 ms (same)                                                           |
| Web: loading the folder's address to the frame that draws its first file     | 2500 ms | 685 ms in a Linux container, 315 ms on Windows (2026-12-23, 16 threads) |
| SIGTERM to exit (exit code 0 required; not on Windows, which has no SIGTERM) | 1000 ms | 13 ms (2026-12-21, 3-core dev machine)                                  |

The figures were measured with the former Node core. It needs the output of `tsc -b`, the web app and Chromium: `pnpm run typecheck`,
`pnpm --filter @fdash-app/web build`, `pnpm exec playwright install chromium`.

The web measure (`tooling/startup/measure-web.mjs`) opens `/?path=/media/listing-10000` in a fresh
Chromium context, so with an empty cache, at 1280 by 800. The page itself takes the time, from the
start of the navigation to the frame that draws the first file of that folder (rows of the other
panel and the parent row do not count). The server is up and has listed the folder once by then, so
the number is the web's own part: loading the page, starting the app, fetching the listing and
drawing it.

The medians and every run go to the job summary; a median over its budget fails the job. The
budgets are about 3.5 times the measured medians (a run with cold caches right after a Docker
build took 1760 and 2510 ms), because CI runners differ and share their machine; they still catch a
start that scans, activates plugins or migrates every time. The web budget is 3.6 times the Linux
median: batches of 7 to 10 runs gave medians of 672 to 690 ms, 745 and 748 ms limited to 2 CPUs,
1308 and 1315 ms limited to 1, and 2082 ms with four busy loops on 2 CPUs. It has no measurement from a
GitHub runner yet; compare it with the job summary. Never raise a budget to make a run pass without
finding the cause. The 10,000 empty files are built once under `.test-tmp/startup/` and reused.

`pnpm measure:plugin-memory` (`tooling/startup/measure-plugin-host-memory.mjs`, Linux only,
after `tsc -b`; not a CI job) starts the core with small plugins, runs one command of each and prints each host's
RSS, PSS and private memory from `/proc` (ADR-0003 "Memory per plugin host": about 44 MiB PSS per
active plugin). The built-in plugins run in the core, not in such a host.

`pnpm bench:core` (`tooling/bench/`, not a CI job) is the black-box core benchmark: listings,
copies, moves, deletes, checksums, downloads, uploads and many jobs through the HTTP and WebSocket
API only, with the memory and CPU time of every process of the core, so any core can be
measured the same way ([benchmarks.md](benchmarks.md)). Its smoke mode runs in the process suite
(`tooling/bench/src/bench.process.test.ts`, on a port the OS picks, so two process suites never
collide).

`tooling/docker/check-image.sh <image>` (CI job "Docker image") checks the built image: its unpacked
size against the budget of its platform (measured with `docker export`, because `docker image inspect` tells the
compressed size on some Docker versions), that the licence texts are in the image (`LICENSE`,
`THIRD-PARTY-NOTICES.md`, the texts of the crates, the web bundle's licence file, the text of the renditions plugin's libwebp),
a healthy start with a read-only root filesystem,
no-new-privileges and PUID/PGID (the owner of a file the server uploads and of a folder a job
worker creates; a zip opened by the built-in archive plugin in its host process), a healthy start with `--user` and no capabilities, the refusal of `PUID=0`, and a
clean `docker stop` (exit code 0 within 5 s). Before it, the job asks the started image whether its web app is of
this build (`tooling/release/src/check-served-build.ts`: one of the scripts the page loads carries the commit).
`deploy/verify.sh` checks the README's deployment
example end to end (README "Verifying the example"); it needs network access for the Caddy and
Authelia images and is run by hand, not in CI.

Both the image and the desktop app are staged by `tooling/docker/stage-runtime.mjs`, which ends
with `node tooling/release/src/cli.ts check-stage <folder> --core-version <version>`: it fails when
a licence text is missing, the web build's id (`apps/web/dist/build.json`) is not the core's
version, or the tree is not a few hundred plain files (500 files or more, over 62 MB, any link,
any `node_modules` folder, no core or one over 33 MB, no plugin host, a part of the Node core). Its rules
(`tooling/release/src/staged-tree.ts`, `staged-shape.ts`) have unit tests, including that the
notices of the renditions plugin name the version of libwebp's crate that is built.

The staging and packaging scripts empty only their own output folders (`apps/desktop/stage`,
`apps/desktop/release`, `apps/web/dist`, `.test-tmp`), never one that a link leads elsewhere, and refuse a target
outside the repository that is not empty (`tooling/release/src/output-folder.ts`).

The tests run the unbundled `tsc` output; what ships is bundled (docs/architecture.md "Runtime
bundles"). `tooling/conformance/src/cases/bundled-host.conformance.ts` bundles the plugin host and
runs a JavaScript plugin in it, able to read only the bundle and the plugin (and a WebAssembly one in the core);
`check-image.sh` covers the core and the bundled plugin host, and `pnpm test:e2e:desktop` with
`FDASH_DESKTOP_EXECUTABLE` the packaged desktop app.

## Desktop app

`pnpm test:e2e:desktop` (`playwright.electron.config.ts`, specs in `e2e/electron/`) drives the
Electron app with Playwright: it starts the repository's build (`pnpm build` first) or the packaged
executable in `FDASH_DESKTOP_EXECUTABLE`, with a fresh data folder under `.test-tmp/e2e-desktop`
(`--fdash-data-dir`) whose `fdash.yaml` names a 10,000-file root and a work root
(`e2e/fixtures/desktop-app.ts`). One test opens the text viewer (its page
must come from `fdash://` and show the file). The other lists the large folder, copies a file as a job, checks that the app does not suggest a
reload (the web build matches the core; meaningful against a packaged app), and finds the main
process's and the core's entries in the desktop log (`<data>/logs/fdash.log`). It needs a display:
`xvfb-run -a` on a server. It is not part of `pnpm check`; CI runs it only on
Windows (the job `desktop`, docs/progress/windows-support.md), so run it
locally after changing apps/desktop, `server/src/desktop/` or the desktop adapters. `desktop-plugins.spec.ts` runs a plugin's
command, uploads files and installs a plugin with a restart of the core; `desktop-thumbnails.spec.ts` and
`desktop-folder-download.spec.ts` do the same for those modules and go with them.
`desktop-detached-viewer.spec.ts` moves a viewer to a window of its own and back, `desktop-plugin-window.spec.ts` a described screen, whose plan runs there.
`desktop-core-lifecycle.spec.ts` looks at the system's processes: the core opens no port, a crashed one is started again under
the same page, and nothing is left when the app is killed. `desktop-package.spec.ts` runs only against a packaged app: a plugin in JavaScript
runs on the Node it brings, a plugin of fdash starts none, and its own executable does not act as Node when asked to.
Electron runs with `--no-sandbox` because the machine's Chromium sandbox helper is not installed.
From the repository the app runs the core that the command builds with cargo first.

`xvfb-run -a node tooling/startup/measure-desktop.mjs [runs]` measures the desktop app as the
Electron spike did: medians of spawn to the first window, to the roots list and to the first rows
of the 10,000-entry folder, and PSS and RSS of all its processes (Linux); results in
docs/progress/m6-performance.md "Desktop".

`node tooling/startup/compare-desktop.mjs <folder for data> <runs> <name>=<executable> <name>=<executable>`
compares two packaged apps in alternating runs with fresh data: start, large listings, thumbnails,
a copy, and memory split into core and Electron (Windows and Linux); results in docs/progress/rust-desktop.md
"Measurement".

The link to the core has ordinary tests: the relay runs against a fake core
(`link-relay.test.ts`, `test-support/fake-core.ts`), and `rust/crates/server/tests/desktop.rs` lets the app's own
`CoreProcess` start the real executable from plain Node (`tests/fixtures/desktop-app.mjs`): a listing, events, a
restart with exit code 75, a crash and the end; `desktop-requests.mjs` asks over the scheme for content, a plugin's page,
capabilities and uploads, and stops reading as many answers as may be open. The latter needs `tsc -b`.

## Page objects

| Page object                                              | File                                   | Covers                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| -------------------------------------------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `FdashApp`                                               | `e2e/pages/fdash-app.ts`               | Opening and reloading the app, keys, notices, function keys, downloads, upload, history back, the others                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `AppHeader`                                              | `e2e/pages/app-header.ts`              | The header (owner decision 2026-12-21): the logo and its app menu ("fdash": Upload, Settings; a popup under the logo or a sheet), one row with the tab strips, where both panels' tabs start, the title bar tokens' fallbacks and the window drag regions by computed style (ADR-0028); `FdashApp.upload` and `openSettings` go through it                                                                                                                                                                                                                                                                                                                                            |
| `DescribedScreen`                                        | `e2e/pages/described-screen.ts`        | A screen that a plugin describes, in its tab: opening it from the menu of a file, fields, buttons, tables with their cells and editors, details and the border to them                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `BrowserHistory`                                         | `e2e/pages/browser-history.ts`         | The address, Back and Forward, loading an address directly (a shared link, also one whose folder shows an error) and reloading                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `CoreTraffic`                                            | `e2e/pages/core-traffic.ts`            | Traffic with the core routed through a test: failed or counted requests, a newer server build                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `LiveEvents`                                             | `e2e/pages/core-traffic.ts`            | The live event WebSocket routed through a test: hold events, drop and restore the connection                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `HeldRequests`                                           | `e2e/pages/core-traffic.ts`            | Core requests held without an answer (a stuck proxy or mount) until released                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `PageFit`                                                | `e2e/pages/page-fit.ts`                | The rule that the page never scrolls (see below), with a self-test that breaks the shell                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `InsecureContext`                                        | `e2e/pages/insecure-context.ts`        | Plain HTTP without `crypto.randomUUID` (removed before the app loads), with a check that it is gone                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `AnyLayout`                                              | `e2e/pages/any-layout.ts`              | The same action in whichever layout is shown (mouse in the dual layout, touch in the single one), the active tab's listing error                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `FilePanel`                                              | `e2e/pages/file-panel.ts`              | One panel: tabs (`tabStrip`, in the header), path bar (also typing a path), file list (rows, cursor (`cursorTo`: by keyboard), selection, sort), status, listing error                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `FilterBar`                                              | `e2e/pages/filter-bar.ts`              | Type to filter (the feature module `filter`): the input at a panel's foot, typing in the list, editing and closing it, unfiltered listings held back so the core filters                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `SettingsDialog`                                         | `e2e/pages/settings-dialog.ts`         | The settings: a window with categories and one page; `show` goes to a category (in one column by way of the list), the methods for single settings go there first; `find` searches; `save` waits until the strip says "Saved" and closes                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `JobsDrawer`                                             | `e2e/pages/jobs-drawer.ts`             | Jobs list: the status line's jobs button as its toggle (`aria-controls`), nothing pending, the panel rising from the jobs row or status lines and covering none (pin), the current job a chip opened, cards (corner, dismiss), the phone's panel above the status line across the screen, its height, the heading row staying put while the rows scroll, closing with the button, Alt+J, Escape, no sideways scroll, jobs by label, their state and actions                                                                                                                                                                                                                           |
| `expectRanToday`                                         | `e2e/pages/job-times-rows.ts`          | Job times (the feature module `job-times`): a jobs list row says when its job ran after its state                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `clearFinishedButton`, `expectClearFinishedOnHeadingRow` | `e2e/pages/clear-finished-button.ts`   | "Clear finished" (the feature module `clear-finished`): the button on the jobs list's heading row, at the row's end before the desktop's pin                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `RETRY`, `retryOnChip`, `retryOnRow`                     | `e2e/pages/retry-jobs.ts`              | Retry (the feature module `retry`): the glyph at the start of a failed job's chip and row                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `PullToRefresh`                                          | `e2e/pages/pull-to-refresh-spinner.ts` | Pull to refresh (the feature module `pull-to-refresh`): a pull from the top of the shown list (`pull`, `pullAndHold`), the spinner (`pull-spinner`) and its status (`expectPhase`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `JobsBar`                                                | `e2e/pages/jobs-bar.ts`                | The jobs row: chips by label in order (newest first), a chip's Start, Answer, a module's job action, Cancel, Discard, Remove and details, its progress, the status line's jobs button and its counts (inside the status line, a press just outside misses it), the row across both panels on a desktop, no sideways scroll, the glyph targets (`elementFromPoint` at and 15 px inside the tile's edges, and just outside it; rows share them)                                                                                                                                                                                                                                         |
| `StatusMessages`                                         | `e2e/pages/status-messages.ts`         | The app's message (live region "Messages"; none in the header): an error opens the jobs, its X dismisses it, an info goes, a message's action (`action(label)`, Undo); on a desktop the band over both status lines (from the left panel's edge to All jobs, its X at its end, covering both counts or leaving them uncovered by a hit test)                                                                                                                                                                                                                                                                                                                                          |
| `expectMousePressShows`, `expectTouchPressShows`         | `e2e/pages/press-feedback.ts`          | The press veil of buttons and menu items (`data-pressed`, an inset shadow) shows while a mouse button or a finger holds a control and goes after the release                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `BookmarkHotlist`                                        | `e2e/pages/bookmarks-hotlist.ts`       | Bookmarks module: the bookmark button of a path row (filled state) and its hotlist: items, choosing, a popup at the button or a sheet on a phone (`panelHotlist`, `singleHotlist`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `SettingsByFinger`                                       | `e2e/pages/settings-by-finger.ts`      | The settings on a phone with a finger alone: categories by tap, taps beside a switch and on a row's texts, the field above the on-screen keyboard, that nothing is wider than the screen, and where a page is scrolled                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `SettingsValues`                                         | `e2e/pages/settings-values.ts`         | "Everywhere \| Phone" in the settings, with the mouse or a finger: which set is shown, what a setting says about the other one, the note that leads there, and the reset of a value                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `UnsavedSettings`                                        | `e2e/pages/unsaved-settings.ts`        | What the settings say of a change that could not be saved: the strip with the setting's name and the way there, or the reason and another try, the dot of its category, and the field that keeps what was typed                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `ShortcutsDialog`                                        | `e2e/pages/shortcuts-dialog.ts`        | The keyboard shortcuts page of the settings: rows by command title, their chords, recording a key, conflict and refusal messages, remove, reset, reset all; `search` uses the search of the settings; `save` waits until the change is stored, the page stays                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `ActionBarSettings`                                      | `e2e/pages/action-bar-settings.ts`     | The "Action bar" page of the settings: the two lists' rows by command title, the marker line between this screen's icons and More, each row's handle ("Move <item>") dragged with a finger or the mouse or moved with the keyboard (to the end or top, cancelled with Escape; waits for what a screen reader hears, like `BookmarkRows`), Reset to defaults; `save` waits until the change is stored, the page stays                                                                                                                                                                                                                                                                  |
| `FileActionDialog`, `ConflictDialog`                     | `e2e/pages/file-dialogs.ts`            | Dialogs of copy, move (target, policy), new folder, rename and delete (waiting, cancel); a job's conflict question                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `UploadConflictDialog`                                   | `e2e/pages/file-dialogs.ts`            | The question about uploaded files whose names exist                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `Pwa`                                                    | `e2e/pages/pwa.ts`                     | The manifest, the service worker, a newer build served, offline                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `ShareTargetSharing`                                     | `e2e/pages/share-target-sharing.ts`    | Share target (the feature module `share-target`, OQ-9): the manifest's `share_target`, files shared as another app does, their folder picker's title                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `ClipboardDrafts`                                        | `e2e/pages/clipboard-drafts.ts`        | Clipboard drafts waiting with the jobs ("Not started"): cards or jobs list rows by what they hold, Start (an icon button), X (Discard), the "waiting to paste" count; the "New clipboard" or "Add to existing" question                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `FolderPicker`                                           | `e2e/pages/folder-picker.ts`           | The folder picker: start groups (open tabs, roots, then modules' groups: bookmarks, one per tab set), folders, up, choose, cancel                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `CommandMenus`                                           | `e2e/pages/menus.ts`                   | Menus (`menu`, `menuitem`): file ("File actions"), tab, path, the app menu ("fdash"), "More actions", "Sort", "Selection"; where a menu opened (at a point, below an element), shortcut hints; entries in order with separators (`---`); category submenus (owner decision 2026-12-21: a `menuitem` with `aria-haspopup="menu"` opening a `menu` named by the category, by hover, Right Arrow or a tap; a flyout beside its parent; the phone sheet's "Back from <category>" row); `choosePluginCommand` runs a plugin command wherever the menu lists it (itself or a submenu), so specs outside the `command-categories` module do not depend on the grouping                       |
| `ListMouse`                                              | `e2e/pages/mouse.ts`                   | The mouse in lists and tab strips: right click, right drag across rows, right hold until a menu shows, middle click; counting browser context menus nobody kept away                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `PanelSplitter`                                          | `e2e/pages/panel-splitter.ts`          | The splitter between the dual layout's panels ("Panel width" `separator`): drag, ratio tip, double click, keys, panel widths                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `PlacesList`                                             | `e2e/pages/menus.ts`                   | The places view: roots and what modules add (bookmarks, saved tab sets), as a dialog (`FdashApp.openPlaces`, Alt+B) or the places drawer of the single layout; entries of a group, opening one                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `BookmarkRows`                                           | `e2e/pages/bookmarks-places.ts`        | Bookmarks module: the bookmarks section of the places view: the handle of each row (`handle`, `drag` by mouse or finger, `moveWithKeys`, `cancelMove`, `announcement`) and Remove (`manageBookmarks` opens it from the hotlist)                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `TabSetDialog`, `clearTabSets`                           | `e2e/pages/tab-sets-dialog.ts`         | Tab sets module: the dialog naming a new tab set; `clearTabSets` empties the `tab-sets` collection for a spec                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `TabSetsMenu`, `addFromPlaces`                           | `e2e/pages/tab-sets-menu.ts`           | Tab sets module: the menu "Tab sets…" opens (a popup or a sheet): its items, opening a set, the "+" of a set's row ("Add <name> to tabs"); `addFromPlaces` presses the same "+" in the places view                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `GoHome`, `panelGoHome`, `singleGoHome`                  | `e2e/pages/go-home.ts`                 | The Go home button of a path row and a press (a click or a tap)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `SingleLayout`                                           | `e2e/pages/single-layout.ts`           | The single layout: one tab strip (in the header), shown list (or its listing error), the phantom "New tab" page, action bar, drop targets, row gestures by real touch                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `SinglePager`                                            | `e2e/pages/single-pager.ts`            | The single layout's pages (`SingleLayout` extends it): paging swipes, the left edge swipe (to the places drawer) and touches in its zone, direction lock                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `PlacesDrawer`                                           | `e2e/pages/places-drawer.ts`           | The single layout's places drawer ("Bookmarks" dialog, `SingleLayout.places`): open at rest, width, the places view in it, closing by a swipe and the scrim, a slow drag from the left edge, and the parts it covers out of reach                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `FileRows`                                               | `e2e/pages/file-rows.ts`               | Rows of a file list and its selection, shared by `FilePanel` and `SinglePager`; `rows` are the entries, `allRows` adds the parent row, `parentRow` (`PARENT_ROW`, "Parent folder")                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `SingleLayoutChecks`                                     | `e2e/pages/single-layout-checks.ts`    | Geometry on a phone: touch target hit areas, 44 px rows, order of the parts, one-row header, path alignment                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `Touch`                                                  | `e2e/pages/touch.ts`                   | Real touch input over CDP `Input.dispatchTouchEvent` on the page's clock: tap, hold, long-press, rest, swipe, touch drag                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `MouseDrag`                                              | `e2e/pages/mouse-drag.ts`              | A mouse drag in progress (`FilePanel.startDrag`): over a target, Shift down or up, Escape, drop; the drag image by its name ("Copy 2 items", "Move 1 item", "Cannot drop here"). `FileRows.expectDropTargetRow` checks the framed row, `FilePanel.dropFiles` drops files from the computer (drag events with a `DataTransfer`), `FilePanel.dropFromDisk` drops real files and folders from the disk over CDP `Input.dispatchDragEvent`, so folders arrive as folder entries                                                                                                                                                                                                           |
| `Painted`                                                | `e2e/pages/painted.ts`                 | What is on the screen in pixels: two places with the same background (`expectSameBackground`), with the documents of plugins' pages held back (`holdPages`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `PluginDialogs`                                          | `e2e/pages/plugin-dialogs.ts`          | A plugin's plan preview ("Plan: <title>": operations, Run, Cancel, `runRefused` for a plan the core refuses) and a plugin task's report ("Report: <title>": table, Copy, Close); `expectDetails` opens the row of a changed file, `showOnly` narrows the list, `expectInCommon` reads what a folder says once; the test plugin `e2e-demo` is written by `make-e2e-root.mjs`, `e2e-tags` by `tag-plugin.ts` (its 1,000 files by `many-songs.ts`)                                                                                                                                                                                                                                       |
| `FileTypesPage`                                          | `e2e/pages/file-types-page.ts`         | The read-only "File types" page of the settings (OQ-11): each file type, and each module section (download formats), as a region named by its heading; `expectFacts` reads its terms and values (`term`, `definition` roles), `expectAbsent`                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `PluginsPage`                                            | `e2e/pages/plugins-page.ts`            | The plugins page of the settings (brief 11.11) and the page of one plugin: each plugin as a region named after it with its switch (`setEnabled`, `expectEnabled`) and "Built in"; `openSettings` opens its page, `expectFacts` reads version, source, permissions and state there, `remove` removes it with its data choice; settings are saved with Enter, keys with `storeKey`; "Install from file…" with the file chooser and the confirmation (permissions, trust statement); the strip's "Restart now" with the "Restarting…" overlay until the page reloads; `POSTERS_PACKAGE` is the manifest-only package it installs (zipped in memory by `fixtures/zip-file.ts` `zipBytes`) |
| `Viewers`                                                | `e2e/pages/viewers.ts`                 | Viewers of plugins (brief 8.7): a viewer as a region named after the file, the buttons of its header (`expectHeaderButtons`), on screen (`expectOpen`) or behind another tab (`expectBehind`), its page by the frame's title (file and viewer), whether it was loaded again (`markPage`, `expectSamePage`), a key in its page or its header, the focus on its header's last button (`expectHeaderEndFocused`), closing it with its tab's X, "Open <name> with" with its choices (viewers, then Download), choosing one (with "Always use") or Download                                                                                                                                |
| `LargeText`                                              | `e2e/pages/large-text.ts`              | The text viewer on a file it does not load whole (`writeHugeText`: numbered lines): the line at the top and at the bottom, its scrollbar (`dragBar`, `expectPosition`), how much text is loaded, the note on what is selected and what a copy of it gives                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `pressWithoutCode`                                       | `e2e/pages/press-without-code.ts`      | A key pressed as a macro key or a remote desktop sends it: a real key event with an empty `code`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `WindowFocus`                                            | `e2e/pages/window-focus.ts`            | The fdash window losing the focus to another window and getting it back, reported as a browser does (the test browser has no window system); the focus moving into a frame is the browser's own                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `writeWorkFiles`, `writeRandomFile`, `zipEntries`        | `e2e/pages/folder-download-files.ts`   | Folder download (the feature module `folder-download`, ADR-0033): folders to download, a large random file to cancel, and a downloaded zip read back by entry with every CRC checked                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |

Every folder listing starts with the parent row `..` (named "Parent folder"). `FileRows.rows`
and `rowNames()` leave it out, so counts and "the first row" mean the folder's entries; a spec
that needs it uses `parentRow` or `allRows`. Home puts the cursor on the parent row, so a spec
that wants the first entry by keyboard uses `FdashApp.cursorToFirstEntry()`.

The roots overview is a `FilePanel` showing roots. The cursor is exposed only through the
listbox's `aria-activedescendant`, so `FilePanel.cursor()` follows that reference; row names in
order are read from the options' `aria-label` (their accessible name). Both stay inside the page
object.

### Row states

How a row looks is read from computed styles of the row an accessible reference names, never from
classes (`FileRows`): the cursor row is the listbox's `aria-activedescendant`, and
`expectCursorDrawn("active" | "inactive" | "none")` reads its `outline-style` (solid in the active
panel, dashed in the other one, none on touch) and expects the cursor fill in the active panel
only. `expectSelectionColour(selected, unselected)` expects a selected row in another text colour
than an unselected one, at normal weight and with no fill of its own (under the active cursor it
has the cursor's fill). `expectNoListFrame()` expects no ring or outline on the
list itself (the active panel shows in its cursor and its accent-tinted path row only). Colours are
compared between rows, not with literal values, so the specs hold in both themes.

A finger's drag and its drop menu ("Copy or move 1 item", with "Copy here" and "Move here") are
`TouchDrag`'s (`e2e/pages/touch-drag.ts`): `toRow`, `toTab` and `viaTab` (rests on a tab until it
springs open, `SPRING_LOAD_MS` from `web-core/gestures`) drive `Touch.dragThrough`, which runs a
check while the finger rests on the last target (the drop frame through
`expectDropTargetRow`, the drag image by its name). Mouse drags (`FilePanel.dragRowTo`, `ListMouse.rightDragAcross`, `PanelSplitter.dragBy`)
move the pointer in steps like a hand does, so the drag sensors start as for a user. Menus are
named by their items' accessible names (`aria-label`), so shortcut hints never count as text. The
browser's own context menu cannot be seen by the page: `ListMouse.watchNativeMenus()` counts
`contextmenu` events that reach the window without `defaultPrevented`, and
`expectNoNativeMenu()` expects none (`desktop-mouse.spec.ts`). Playwright's Chromium sends
`contextmenu` on the press as Linux does; `ListMouse.browserMenuEventAt(point)` sends it at the
element hit there as Windows does on the release (`rightClickAsWindows`, `holdRightAsWindows`,
`desktop-native-menu.spec.ts`). Touch helpers take their thresholds (long-press time, direction lock,
the left edge zone, edge exclusion, pull distance, 44 px targets) from `web-core/gestures`, so tests and app agree;
`mobile-thresholds.spec.ts` touches just inside and just outside each of them. A swipe rests the
finger before lifting it, so Chrome starts no fling (a tap during a fling only stops it, no click,
as on a phone), then lets the pages' glide run on the page's clock and waits until the browser's
own scrolling is at rest (no scroll event for six rendered frames; see "Time and motion").

Touch targets are checked by their hit area, not their box (`SingleLayoutChecks.expectTouchTargets`):
`elementFromPoint` 21 px above, below, left and right of a control's centre must hit the control,
while the control looks at most 36 px tall; file rows are exactly 44 px. The check waits for at
least one target, so a renamed role cannot make it pass empty.

Every spec imports `test` and `expect` from `e2e/fixtures/test.ts`. Its automatic `cleanState`
fixture runs before every test: it removes jobs and clipboard drafts, gives the work root its known
contents, sets the stored settings to the defaults and enables every plugin a test disabled. A module's per-user data is cleared by the
module's own specs in a `beforeEach` (`clearBookmarks`, `clearTabSets` in its page objects), so the
fixture survives removing the module. Specs keep no
resets or restores of their own; a `beforeEach` only adds data a file needs (many files, long
names). The settings live in the core and are put back before every test, those for phones too (`resetSettings`, `resetPluginSettings`).

The second automatic fixture, `csp`, watches every test's page and frames for
Content-Security-Policy violations (`securitypolicyviolation`, reported on the console by an init
script, page object `CspViolations`) and fails the test when there is one: the whole suite runs
the built app under its production policy. A test that provokes a violation on purpose checks it
and calls `csp.forget()`.

**Service worker.** `playwright.config.ts` blocks the app's service worker (`serviceWorkers: "block"`):
it takes the page over at some moment after the load, and Playwright advises blocking workers where
requests seem to miss `page.route`. In CI on 2026-12-24 a save reached the core although a test held its
path, and the trace did not list the request; the worker is the likely cause, not a proven one (the race
could not be reproduced). The specs of the installable app (`pwa*.spec.ts`) allow the worker with
`test.use({ serviceWorkers: "allow" })`.

Specs named `desktop-*.spec.ts` run only on `desktop-chromium`, `mobile-*.spec.ts` only on
`android-chromium` (Pixel 7 with real touch); the others run on both.

Planned with their features: `PluginSettings` (M5).

## Time and motion

The end-to-end suite never waits for real time to pass and never for an animation (owner decision
2026-12-22). This is test support only: the app is styled and timed as always, and the styling
rules (AGENTS.md "Styling") concern the app, not these test helpers.

- **Motion off.** `playwright.config.ts` sets `reducedMotion: "reduce"`, and the automatic
  `stillPage` fixture (`e2e/fixtures/still-page.ts`) adds to every document of the page, frames
  included, a stylesheet that under reduced motion sets `transition: none`, `animation: none` and
  `scroll-behavior: auto` with `!important` on every element. A test that checks an animation's
  course turns motion on with `FdashApp.allowMotion()` (reduced motion off, which also lifts the
  stylesheet), never with CSS in a spec: `desktop-hold-indicator.spec.ts` (the ring fills).
- **The page's clock is the test's.** The same fixture installs Playwright's clock
  (`page.clock.install()`) before the page opens anything; it runs as usual until a page object
  moves it on with `page.clock.runFor(ms)`, which fires the timers, intervals and animation frames
  due. Every timer of the app runs on it: `setTimeout`, `requestAnimationFrame`, `Date.now()` (the
  web `Platform.now` clock behind the long-press, the right-hold menu, the pull spinner's minimum
  spin, status message and job chip times, the spring-loaded tabs). A hold (`Touch.holdAt`,
  `longPress`, `rest`, `ListMouse.holdRight`), a gesture's pace (`Touch.moveTo`) and the time
  something lingers (`StatusMessages.expectInfoGoes`, `JobsBar.expectChips([])`,
  `PullToRefresh.expectSpinEnds`) move the clock. Touch events carry the clock's time as their CDP
  `timestamp`, so `event.timeStamp`, the app's speeds and the browser's fling see the gesture at the
  pace it describes. `FdashApp.stopTime()` stops the clock so a test looks at each moment
  (`passTime(ms)` moves it), `runTime()` lets it run again.
- **Waits are for a state.** Page objects wait with web-first assertions, `expect.poll` or
  `page.waitForFunction`; `waitFrames(page, n)` (`e2e/pages/frames.ts`) waits for real rendered
  frames where the browser does something on its own (resize observers, its scrolling). No
  `waitForTimeout`, no `setTimeout`/`setInterval`, also not in a script for the page: ESLint
  forbids them in `e2e/**/*.ts` (`noRealTime` in `eslint.config.mjs`, proven by
  `tooling/architecture/src/e2e-real-time.test.ts`).
- **A hidden element proves nothing behind a modal.** While a dialog is open the rest of the page
  is hidden from the accessibility tree, so a role locator behind it counts as hidden at once. A
  test that confirms a dialog and then waits for something to disappear first waits for the dialog
  to close (`FileActionDialog.expectClosed`). A value a poll reads is read in one go
  (`FileRows.cursor()` reads the active descendant and its name in one `evaluate`): a second
  lookup by an id read before waits forever once that element goes away, and the poll never
  samples again.
- **The one exception** is `desktop-viewer-timeline.spec.ts`, which measures the viewer's real
  speed: it opts out with `test.use({ realClock: true, reducedMotion: "no-preference" })` and polls
  its marks every 20 ms with `expect.poll`.
- **Server time is not the page's.** Moving the page's clock moves it ahead of the server's. A
  finished job's chip does not mix the two: it lingers 3 s counted from when the page saw the job
  end, on the page's clock. Tests that look at the linger stop the clock first and move it in small steps.

## Accessibility scans

The UI targets WCAG 2.2 AA (brief 11.10). `e2e/desktop-a11y.spec.ts` and `e2e/mobile-a11y.spec.ts`
bring the app into its main states (the dual layout with a selection; the file, tab, path and app
menus; path edit; typed text; the delete, new folder and conflict dialogs and rename in place; the
jobs panel with a failed and a waiting job; Settings, shortcuts while recording, Plugins and a
plugin's settings; a plugin's form; the text viewer; on a phone the single layout, selection mode,
a sheet menu drilled into a category and the places drawer), each in the light and the dark theme,
and scan each with axe-core through the page object `AccessibilityScan`
(`e2e/pages/accessibility-scan.ts`, tags `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, `wcag22aa`).
Any violation fails the test with its rule and elements. Contrast that axe cannot decide (text
over an image or a gradient) is attached to the report and does not fail: token contrast is proven
by `theme-tokens.test.ts`. A rule is switched off only in `DISABLED_RULES` with a reason naming its
item in `docs/progress/m6-accessibility.md`. A new state worth scanning (a new dialog, menu or
page) is added to these specs.

Keyboard and target checks that axe cannot make live in `KeyboardAccess`
(`e2e/pages/keyboard-access.ts`): reaching a control by Tab or the arrows, a visible outline on the focused
element in forced colours, the page title, and the phone status line's 24 px targets that never
overlap (`desktop-keyboard-access.spec.ts`, `mobile-keyboard-access.spec.ts`).

## The page never scrolls

The app never scrolls or overflows as a whole, on desktop or phone, in either layout (owner
requirement, M4): `html`, `body`, `#root` and the shell are exactly the viewport (`100dvh` with a
`100vh` fallback) with `overflow: hidden` and `overscroll-behavior: none`; only inner areas scroll
(the file list vertically, tab strips horizontally, dialogs and the jobs panel internally). Grid and
flex children that hold a scroller have `min-width: 0` and `min-height: 0`, and long names, paths,
tab titles and notices are cut with an ellipsis or wrap inside their box. Dialogs fit the viewport
down to 320 px. `html`, `body`, `#root` and the shell clip their content, so their sizes alone prove
nothing: `FdashApp.expectNoPageOverflow()` (`PageFit`) asks `main` and every ancestor of it to scroll
as far as it can and expects none to move or to have more content than room, expects the window at
0, 0 (also after a wheel), every open dialog and menu inside the viewport, and the header, the tab
strips, `main` and the bottom toolbar ("Function keys" or "Actions") fully inside it. A resize waits
until the layout followed it. A self-test in `page-overflow.spec.ts` puts a 3000 px block into the
shell (and scrolls it) and expects the check to fail;
`e2e/page-overflow.spec.ts` runs it on both projects at widths 320, 412, 860, 940 and 1400 in the
roots overview, a folder with a 200-character name and a deep path, with the reload notice, the jobs
drawer, a selection (the action bar in selection mode), a clipboard draft with the jobs, each dialog, the menus
(tab, path, More actions, Sort, Selection), the drop menu and a conflict question
open.

## `data-testid` registry

Status `in use` means the value exists in the code; `planned` values are reserved names for upcoming
features and may change until they are in use.

| data-testid              | Element                                                                                                                                            | Why no role or name is enough                                                                                                                            | Status                                                                      |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| `file-panel-left`        | Left file panel                                                                                                                                    | Two panels share the same role and structure                                                                                                             | dropped (M2): a region named "Left panel"                                   |
| `file-panel-right`       | Right file panel                                                                                                                                   | Same as above                                                                                                                                            | dropped (M2): a region named "Right panel"                                  |
| `tab-strip`              | Tab strip of a panel                                                                                                                               | A tablist exists per panel; identifies the panel's strip                                                                                                 | dropped (M2): a tablist named "<panel> tabs"                                |
| `file-row`               | One entry in a file list                                                                                                                           | Rows have a role, but tests need the row container of a named entry                                                                                      | dropped (M2): an option named after the entry                               |
| `jobs-drawer`            | Jobs drawer                                                                                                                                        | A region whose title changes with its state                                                                                                              | dropped (M4): the jobs corner, by role and name                             |
| `new-tab-page`           | "+ New tab" phantom page on mobile                                                                                                                 | Not interactive, no accessible name                                                                                                                      | in use                                                                      |
| `row-icon`               | Type icon of a row (tap target)                                                                                                                    | Part of a listbox option; a control inside an option is not allowed                                                                                      | in use                                                                      |
| `pull-spinner`           | Pull-to-refresh spinner                                                                                                                            | Decorative (`aria-hidden`); its state is announced by a status                                                                                           | in use                                                                      |
| `file-type-icon`         | File type icon of a row                                                                                                                            | Decorative (`aria-hidden`); the option is named after the entry                                                                                          | in use                                                                      |
| `row-selected-mark`      | Check mark a selected row shows in place of its type icon                                                                                          | Decorative (`aria-hidden`); the option's `aria-selected` carries the state                                                                               | in use                                                                      |
| `secondary-text`         | Text that describes a row or a choice, after its name (the volume name of a drive)                                                                 | A plain text beside the name; the element's accessible name holds both                                                                                   | in use                                                                      |
| `row-thumbnail`          | Thumbnail of a row in place of its type icon (ADR-0034); `data-state` loading, loaded                                                              | Decorative (`aria-hidden`); the option is named after the entry                                                                                          | in use                                                                      |
| `viewer-page`            | The iframe of a viewer's plugin page                                                                                                               | An iframe has no role; its title names it, but title locators are not allowed                                                                            | in use                                                                      |
| `text-place`             | Where the reader of the text viewer is: percent and size in a large file, the line at the top with line numbers on                                 | It changes at every step of scrolling, so it is no live region and has no role                                                                           | in use                                                                      |
| `menu-item-icon`         | Icon before a menu item's label                                                                                                                    | Decorative (`aria-hidden`); the menu item is named by its label                                                                                          | in use                                                                      |
| `leading-icon`           | Command icon before a text label                                                                                                                   | Decorative (`aria-hidden`); the button is named by its text                                                                                              | in use                                                                      |
| `plugin-badge`           | Puzzle badge on a plugin command's icon                                                                                                            | Decorative (`aria-hidden`); the command is named by its title (ADR-0026)                                                                                 | in use                                                                      |
| `plugin-icon`            | A plugin's own SVG icon (a mask): a command's or a file type's                                                                                     | Decorative (`aria-hidden`); drawn as a CSS mask, it has no role (ADR-0026, OQ-7)                                                                         | in use                                                                      |
| `reorder-grip`           | Drag grip of a `ReorderList` row                                                                                                                   | Decorative (`aria-hidden`); Move up and Move down are its accessible way                                                                                 | dropped (2026-12-22): rows reorder by `SortableList` handles, named buttons |
| `ui-root`                | The UI root (`UiRoot`)                                                                                                                             | A plain container with no role; it carries the theme and input tokens                                                                                    | in use                                                                      |
| `drop-target-row`        | Marker inside the row a drop would go into                                                                                                         | The frame is a style only; drag states have no ARIA role (`aria-dropeffect` is deprecated)                                                               | in use                                                                      | in use |
| `drag-icon`              | Icon of the drag image                                                                                                                             | Decorative (`aria-hidden`); the drag image is named by what a drop does                                                                                  | in use                                                                      | in use |
| `count-badge`            | A count on a button (the jobs button)                                                                                                              | Decorative (`aria-hidden`); the button's name says what the counts mean                                                                                  | in use                                                                      |
| `hold-indicator`         | Ring at the pointer while a button is held                                                                                                         | Decorative (`aria-hidden`); what the hold does is the menu that opens                                                                                    | in use                                                                      |
| `tab-strip-scroller`     | Scroll area of a tab strip (the tablist, then New tab)                                                                                             | A plain scrolling container with no role; page objects use it as the strip (its tab list, then New tab) and check it is no window drag region (ADR-0028) | in use                                                                      |
| `tab-icon`               | An icon a tab draws: the roots tab's drive, a locked tab's lock                                                                                    | Decorative (`aria-hidden`) inside a tab, whose children are presentational; the tab is named by its title                                                | in use                                                                      |
| `tab-insertion-marker`   | Bar showing where a dragged tab will go (`data-side` before or after)                                                                              | Decorative (`aria-hidden`); the move is announced in the status line when it happens                                                                     | in use                                                                      |
| `tab-strip-hidden-start` | Fade at a tab strip's start while tabs are hidden past it                                                                                          | Decorative (`aria-hidden`); "All tabs" lists every tab                                                                                                   | in use                                                                      |
| `tab-strip-hidden-end`   | Fade at a tab strip's end while tabs are hidden past it                                                                                            | Decorative (`aria-hidden`); "All tabs" lists every tab                                                                                                   | in use                                                                      |
| `menu-boundary`          | Invisible box an anchored menu stays inside sideways (its panel's width)                                                                           | Decorative (`aria-hidden`, invisible); unit tests read the width it was given                                                                            | in use                                                                      |
| `settings-status`        | What the strip of the settings says about saving ("Saved")                                                                                         | A `status` without a name; pages of the settings have others                                                                                             | in use                                                                      |
| `settings-strip`         | The strip below the page of the settings                                                                                                           | A plain container with no role; page objects check that what it says is inside it                                                                        | in use                                                                      |
| `image-placeholder`      | The image viewer page's blurred ThumbHash placeholder (ADR-0034, viewer use)                                                                       | Decorative (`aria-hidden`, empty `alt`); the picture is named after the file once it is drawn                                                            | in use                                                                      |
| data-testid              | Element                                                                                                                                            | Why no role or name is enough                                                                                                                            | Status                                                                      |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------                                               | --------------------------------------------------------------------------- |
| `file-panel-left`        | Left file panel                                                                                                                                    | Two panels share the same role and structure                                                                                                             | dropped (M2): a region named "Left panel"                                   |
| `file-panel-right`       | Right file panel                                                                                                                                   | Same as above                                                                                                                                            | dropped (M2): a region named "Right panel"                                  |
| `tab-strip`              | Tab strip of a panel                                                                                                                               | A tablist exists per panel; identifies the panel's strip                                                                                                 | dropped (M2): a tablist named "<panel> tabs"                                |
| `file-row`               | One entry in a file list                                                                                                                           | Rows have a role, but tests need the row container of a named entry                                                                                      | dropped (M2): an option named after the entry                               |
| `jobs-drawer`            | Jobs drawer                                                                                                                                        | A region whose title changes with its state                                                                                                              | dropped (M4): the jobs corner, by role and name                             |
| `new-tab-page`           | "+ New tab" phantom page on mobile                                                                                                                 | Not interactive, no accessible name                                                                                                                      | in use                                                                      |
| `row-icon`               | Type icon of a row (tap target)                                                                                                                    | Part of a listbox option; a control inside an option is not allowed                                                                                      | in use                                                                      |
| `pull-spinner`           | Pull-to-refresh spinner                                                                                                                            | Decorative (`aria-hidden`); its state is announced by a status                                                                                           | in use                                                                      |
| `file-type-icon`         | File type icon of a row                                                                                                                            | Decorative (`aria-hidden`); the option is named after the entry                                                                                          | in use                                                                      |
| `row-selected-mark`      | Check mark a selected row shows in place of its type icon                                                                                          | Decorative (`aria-hidden`); the option's `aria-selected` carries the state                                                                               | in use                                                                      |
| `row-thumbnail`          | Thumbnail of a row in place of its type icon (ADR-0034; ui-kit `thumbnailLeading`, drawn by the module `thumbnails`); `data-state` loading, loaded | Decorative (`aria-hidden`); the option is named after the entry                                                                                          | in use                                                                      |
| `viewer-page`            | The iframe of a viewer's plugin page                                                                                                               | An iframe has no role; its title names it, but title locators are not allowed                                                                            | in use                                                                      |
| `menu-item-icon`         | Icon before a menu item's label                                                                                                                    | Decorative (`aria-hidden`); the menu item is named by its label                                                                                          | in use                                                                      |
| `leading-icon`           | Command icon before a text label                                                                                                                   | Decorative (`aria-hidden`); the button is named by its text                                                                                              | in use                                                                      |
| `plugin-badge`           | Puzzle badge on a plugin command's icon                                                                                                            | Decorative (`aria-hidden`); the command is named by its title (ADR-0026)                                                                                 | in use                                                                      |
| `plugin-icon`            | A plugin's own SVG icon (a mask): a command's or a file type's                                                                                     | Decorative (`aria-hidden`); drawn as a CSS mask, it has no role (ADR-0026, OQ-7)                                                                         | in use                                                                      |
| `reorder-grip`           | Drag grip of a `ReorderList` row                                                                                                                   | Decorative (`aria-hidden`); Move up and Move down are its accessible way                                                                                 | dropped (2026-12-22): rows reorder by `SortableList` handles, named buttons |
| `ui-root`                | The UI root (`UiRoot`)                                                                                                                             | A plain container with no role; it carries the theme and input tokens                                                                                    | in use                                                                      |
| `drop-target-row`        | Marker inside the row a drop would go into                                                                                                         | The frame is a style only; drag states have no ARIA role (`aria-dropeffect` is deprecated)                                                               | in use                                                                      | in use |
| `drag-icon`              | Icon of the drag image                                                                                                                             | Decorative (`aria-hidden`); the drag image is named by what a drop does                                                                                  | in use                                                                      | in use |
| `count-badge`            | A count on a button (the jobs button)                                                                                                              | Decorative (`aria-hidden`); the button's name says what the counts mean                                                                                  | in use                                                                      |
| `hold-indicator`         | Ring at the pointer while a button is held                                                                                                         | Decorative (`aria-hidden`); what the hold does is the menu that opens                                                                                    | in use                                                                      |
| `tab-strip-scroller`     | Scroll area of a tab strip (the tablist, then New tab)                                                                                             | A plain scrolling container with no role; page objects use it as the strip (its tab list, then New tab) and check it is no window drag region (ADR-0028) | in use                                                                      |
| `tab-icon`               | An icon a tab draws: the roots tab's drive, a locked tab's lock                                                                                    | Decorative (`aria-hidden`) inside a tab, whose children are presentational; the tab is named by its title                                                | in use                                                                      |
| `tab-insertion-marker`   | Bar showing where a dragged tab will go (`data-side` before or after)                                                                              | Decorative (`aria-hidden`); the move is announced in the status line when it happens                                                                     | in use                                                                      |
| `tab-strip-hidden-start` | Fade at a tab strip's start while tabs are hidden past it                                                                                          | Decorative (`aria-hidden`); "All tabs" lists every tab                                                                                                   | in use                                                                      |
| `tab-strip-hidden-end`   | Fade at a tab strip's end while tabs are hidden past it                                                                                            | Decorative (`aria-hidden`); "All tabs" lists every tab                                                                                                   | in use                                                                      |
| `menu-boundary`          | Invisible box an anchored menu stays inside sideways (its panel's width)                                                                           | Decorative (`aria-hidden`, invisible); unit tests read the width it was given                                                                            | in use                                                                      |
| `settings-status`        | What the strip of the settings says about saving ("Saved")                                                                                         | A `status` without a name; pages of the settings have others                                                                                             | in use                                                                      |
| `settings-strip`         | The strip below the page of the settings                                                                                                           | A plain container with no role; page objects check that what it says is inside it                                                                        | in use                                                                      |

`new-tab-page`, `row-icon`, `pull-spinner`, `file-type-icon`, `row-selected-mark`, `secondary-text`, `row-thumbnail`, `menu-item-icon`, `leading-icon`, `plugin-badge`, `plugin-icon`, `ui-root`, `drop-target-row`, `drag-icon`, `count-badge`, `hold-indicator`, `tab-icon`, `tab-insertion-marker`, `tab-strip-hidden-start`, `tab-strip-hidden-end`, `tab-strip-scroller`, `menu-boundary`, `settings-status`, `settings-strip` are the `data-testid` values in use (`ui-root` only to read the theme the page applies and the drag cursor it shows). The row icon toggles the row's
selection when tapped (owner decision 2026-12-20); keyboard and screen reader users select through
the listbox (Space, Shift+arrows) and the selection commands, so the icon needs no role of its own.
