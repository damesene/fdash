# AGENTS.md

Rules for every coding agent (and human) working in this repository. They are copied from the hard
constraints of the implementation brief (`docs/brief.md`, sections 2, 4 and 15) plus decisions taken
since (`docs/decisions-log.md`, `docs/adr/`). The brief is the source of truth; if this file and the
brief disagree, the brief wins and this file must be fixed.

## Workflow

1. Before starting work, read `docs/progress/STATUS.md`, the current milestone plan in
   `docs/progress/`, and the sections of `docs/brief.md` relevant to the task. Read
   `docs/architecture.md`, and the topic file it links for the part you touch, before changing structure.
2. Work milestone by milestone (brief section 16). Reviews follow `docs/progress/review-checklist.md`. A milestone starts only when the previous one meets
   its acceptance criteria, its review is clean and `docs/progress/STATUS.md` lists it as done
   (there are no milestone tags).
3. Never silently deviate from a hard constraint. If you believe one is wrong, write a proposed ADR in
   `docs/adr/` (status `Proposed`) explaining the problem and the alternative, then keep following the
   brief until the owner decides.
4. Decisions not covered by the brief:
   - small and easy to reverse: decide and add one line to `docs/decisions-log.md` (date, decision,
     reason);
   - significant but reversible: pick the conservative option behind an interface, write an ADR with
     status `Proposed`, and add it to the "To confirm afterwards" table in `docs/progress/STATUS.md`;
   - irreversible or contrary to the brief: do not decide; add it to `docs/progress/open-questions.md`
     with options, recommendation, confidence, default and cost of change.
5. If a port, contract or domain type turns out to be wrong, change it properly (code, docs, ADR) and
   list the change under "To confirm afterwards". Never work around it outside the ports.
6. Update `docs/architecture.md` in the same change that alters the architecture: structure and rules
   there, a part's details in its topic file under `docs/architecture/` (`architecture-doc.test.ts`
   keeps the overview small).
7. `pnpm check` must pass before every commit. Commits follow Conventional Commits.
8. Never disable, skip or weaken tests, lint rules or architecture checks to make them pass. Fix flaky
   tests; never delete them.
9. Everything in the repository is written in English. Never use an em dash. (The owner prefers to be
   addressed in Czech in conversation.)
10. Work on branch `dev`. `main` holds what is released: it moves only at a release, only with the owner's yes and only
    forward to a commit of `dev` (docs/releasing.md "Branches"). Never force-push.
11. Every change that users notice adds a line under "Unreleased" in the same change: in `CHANGELOG.md`, or in
    `apps/desktop/CHANGELOG.md` when only the desktop app has it (docs/releasing.md "Changelog").

## Where things go

| Path                     | Content                                                                                        |
| ------------------------ | ---------------------------------------------------------------------------------------------- |
| `docs/brief.md`          | Approved implementation brief. Change only with the owner's approval.                          |
| `docs/architecture.md`   | Living overview of the system as built, linking the topic files.                               |
| `docs/architecture/`     | One file per topic with the details of a part (plugin hosts, layouts, stored state, ...).      |
| `docs/adr/`              | Architecture decision records, `NNNN-kebab-title.md`, from `docs/adr/template.md`.             |
| `docs/decisions-log.md`  | Small decisions, one line each.                                                                |
| `docs/testing.md`        | UI test rules, page objects and the `data-testid` registry.                                    |
| `docs/progress/`         | `STATUS.md`, `open-questions.md`, milestone plans (`m1-plan.md`) and reviews (`m1-review.md`). |
| `docs/releasing.md`      | How to release the server line (`v*`) and the desktop line (`desktop-v*`), owner steps.        |
| `docs/plugins.md`        | The plugin author's guide (SDK, manifest, capabilities, page builds).                          |
| `THIRD-PARTY-NOTICES.md` | Where the licence texts of shipped third-party code are.                                       |

## Architectural principles

1. **Dependency rule.** Dependencies point inwards: executable and apps → adapters → application → domain. Domain and
   application contain no framework and no I/O.
2. **Ports and adapters.** Every interaction with the outside world (filesystem, database, processes,
   network, clock, randomness, browser APIs) goes through a port defined in an inner layer and
   implemented in an outer layer. Repository ports are asynchronous so any store can be swapped.
3. **Every long or risky operation is a job in its own OS process.** The server process never does bulk
   file I/O. A crash, hang or memory blow-up in one job must not affect the server, the UI or other
   jobs, and every job must be killable. Exception (ADR-0051): a scan of a text file for a viewer (lines, matches)
   runs in a worker process of its own and can be killed, but is not a job: it is not stored, not listed, and ends
   with its request.
4. **Plan, then execute.** Every filesystem mutation is first a `Plan` (a list of `Operation`s),
   validated by the core, optionally previewed, and only then executed by the core job runtime.
   Plugins produce plans; they never mutate files themselves.
5. **One writer to persistent state.** Only the server process (`fdash-server`, not its worker mode) opens SQLite and
   writes the JSON state files. Workers and plugin hosts report through IPC.
6. **Contracts are shared and validated.** Every wire format (HTTP, WebSocket, worker IPC, plugin RPC,
   plugin manifest, `fdash.yaml`) is a zod schema in `@fdash-app/contracts`, from which the core's types and checks are
   generated, and validated on both sides. Storage formats (JSON state files, SQLite rows) belong to `fdash-adapters`.
7. **Commands, not handlers in components.** User actions are commands with ids, resolved and executed
   by frontend application logic, never implemented inside React components.
8. **Layout is presentation, state is model.** Panels, tabs, selection and cursor live in a pure model.
9. **Plugins depend only on the plugin API.** It has a version of its own (ADR-0020), raised by every change that affects
   plugins. An SDK helps to develop against one version of it; plugin code imports nothing else of fdash.
10. **Fail loudly at boundaries.** Invalid external input is rejected with a typed error at the
    boundary. Inside the core, expected failures are values (`Result`), not exceptions.
11. **Testable by construction.** Every use case is testable with in-memory adapters, without
    processes, network or disk.
12. **Identity everywhere, authentication nowhere (v1).** Every request resolves to a `UserIdentity`
    through `IdentityProvider` (v1: always `owner`). User-owned records carry `ownerId` and use cases
    filter by it. fdash has no login; it runs behind a protecting reverse proxy.
13. **Job coordination is application logic.** `JobCoordinator` (`fdash-application`) owns queueing, lanes,
    limits, state transitions and persistence; the `WorkerPool` adapter only spawns, messages and kills
    worker processes (ADR-0007), which are the core's own executable started with `--fdash-job=<id>`.
14. **Deployment-agnostic.** No Docker or Linux assumptions outside adapters and Docker files; the web
    UI talks to the core only through the `CoreClient` port (brief section 14).
15. **Process links only through `MessageTransport`** (ADR-0014): the child's stdin and stdout with the frames of
    `contracts/src/ipc/link-frames.ts`. JSON messages carry plain JSON; binary data over about 1 MiB (file content)
    never goes into a message but through a binary stream. Plugin code in a job runs in a plugin sandbox process,
    never in the worker (ADR-0013). Exception: in the desktop app the main process and its windows use Electron
    message ports behind `ChannelPort` with the same rules (ADR-0014 amendment 2026-12-23).
16. **Structured paths** (ADR-0004). `VfsPath { rootId, mount?, segments[] }` on the wire and in
    storage; the escaped text form only for display and URLs. Never join names into path strings,
    never normalise names, keep names with invalid UTF-8 reversible.
17. **Access checks in every use case** (ADR-0016). Each use case calls `AccessPolicy`; a test of `fdash-core-api` asks
    every route under a deny-all policy (`rust/crates/core-api/tests/api/dispatcher.rs`), and each
    module asks its own with `route_problems`.
18. **Evolvable formats.** Stored JSON carries `schemaVersion` with migrations (ADR-0018); user data
    carries revisions (ADR-0019); every contract schema converts losslessly to JSON Schema; API and
    WebSocket payloads are versioned (ADR-0015); the plugin API has a version, and what a host may lack is a capability (ADR-0020);
    mutating requests are idempotent (ADR-0017).

## Repository layout

```
apps/
  plugin-host/     Entry point of a plugin host or plugin sandbox process for JavaScript plugins (Node)
  web/             React SPA (UI layer and browser adapters), PWA
  desktop/         Electron desktop app: main process (window, `fdash:` scheme) and preload; the core is a
                   child process (`fdash-server desktop`)
packages/
  contracts/       zod schemas for every wire format; the Rust types and checks are generated from them
  plugin-sdk/      SDK of the plugin API for plugin authors (entry points `server`, `web`, `testing`,
                   `vite` for plugin page builds and `page/*` for the page theme and stylesheet)
  fdash-plugin-sdk/ The SDK for plugins written in Rust (a crate, not published yet)
  web-core/        Frontend model and logic without React
  ui-kit/          Presentational React components (props in, events out)
plugins/           Built-in plugins, same format and SDK as external plugins; those in Rust share the
                   workspace `plugins/Cargo.toml`
templates/plugin/  Template for new plugins
tooling/           Shared tsconfig, ESLint and dependency-cruiser configs, architecture tests,
                   Docker entrypoint, runtime staging and image checks (`tooling/docker`), startup
                   measurement, `pnpm dev` and the supervisor of the e2e server (`tooling/dev`),
                   core benchmark (`tooling/bench`), conformance suite of the core
                   (`tooling/conformance`), desktop staging
                   (`tooling/desktop`), release notes, tag and staged-tree checks (`tooling/release`),
                   fingerprints of the plugin API and the HTTP API (`tooling/api-guard`), what a CI run
                   leaves out and whether it passed (`tooling/ci`),
                   icon generation (`tooling/icon`), the preview (`tooling/preview`), the preview of described screens and its
                   samples (`tooling/screen-preview`, `tooling/sample-screens`), WIT code
                   generation and the Rust guest (`tooling/wit-*`), the Wasm test plugin, the
                   build and check of the plugins in Rust (`tooling/rust-plugins`), the check of the Rust
                   workspace (`tooling/rust`) and its code generation (`tooling/rust-codegen`)
rust/              The core, one crate per layer in `rust/crates/`, one per removable feature in `rust/modules/` (see "Rust core"):
  json/            JSON values, read and written as JavaScript does
  domain/          Entities, value objects, domain services, domain errors. No I/O.
  contracts/       Wire types and schema tables (generated), their checks, the frames of process links
  application/     Use cases, ports, JobCoordinator. No I/O.
  core-api/        Transport-neutral core API: routes, validation, identity, DTO mapping, error bodies, stream
                   routes, event protocol; `wire`: domain to wire codecs (OQ-3 A)
  os/              Calls of the operating system (files, processes); the only `unsafe` code
  adapters/        Implementations of the application ports
  job-runtime/     Code executed inside worker processes
  wasm-host/       Runs one WebAssembly plugin in wasmtime, in a process of its own
  server/          The executable `fdash-server`: composition root, HTTP/WS transport, static web assets, the
                   desktop app's core, and the modes of a worker, a WebAssembly plugin, its compiler and the reader of
                   plugin repositories
  modules/<name>/  A feature of the core that can be removed, whole: its rules, routes and I/O (ADR-0056)
spikes/            Throwaway spikes kept for reference (Electron, image codecs, OQ-6 plugins, described screens in Rust); not built
                   by `pnpm check`
deploy/            Deployment example of the README (Caddy, Authelia, fdash) and its verify script
docs/              See "Where things go"
```

## Allowed imports

| Package            | May import (workspace)                                 | Must not import                                                   |
| ------------------ | ------------------------------------------------------ | ----------------------------------------------------------------- |
| `contracts`        | nothing (third party: zod)                             | any workspace package                                             |
| `plugin-sdk`       | `contracts`                                            | web packages, apps                                                |
| `web-core`         | `contracts`                                            | React, DOM globals (use ports), Node packages, `ui-kit`, apps     |
| `ui-kit`           | nothing internal (third party: React, Radix, Tailwind) | any workspace package                                             |
| `apps/plugin-host` | `contracts`                                            | everything else in the workspace                                  |
| `apps/web`         | `web-core`, `ui-kit`, `contracts`                      | Node packages, `plugin-sdk` (plugin UI runs in sandboxed iframes) |
| `apps/desktop`     | `contracts`                                            | everything else in the workspace; it starts the core as a process |
| `plugins/*`        | `plugin-sdk` only                                      | everything else                                                   |

Which crate may depend on which, and on what from outside, is `RUST_CRATES` in
`tooling/architecture/src/rust-workspace.ts`.

Additional rules:

- No deep imports across packages. Each package exposes its public API through `src/index.ts`
  (`plugin-sdk` through `server`, `web`, `testing`, its test harness, `vite`, its page build
  config, and the static `page/*` files; `web-core` also through `testing` for in-memory fakes).
- `contracts` knows nothing about the domain. DTO to domain mapping lives in `fdash-core-api`: its request
  handlers map API DTOs, its `wire` codecs serve every boundary (worker IPC, stored jobs).
- Request handling that is not specific to HTTP (validation, identity, idempotency, use case calls,
  DTO mapping, response validation, error bodies, stream routes, the event protocol) lives in `fdash-core-api`
  (`CoreApi`). `fdash-server` keeps only what is HTTP: CSRF and Origin, body limits, connections,
  WebSocket frames, static files. A new route is a contract plus a handler in `core-api/src/handlers/` (or a stream
  handler in `core-api/src/streams/`), or for a module a contract in its contracts folder plus a handler in its `api/`.
  The web client's call of a JSON route is derived from its contract (web-core `RouteCalls`), never
  written by hand (`derived-client.test.ts`).
- Runtime interfaces that plugins program against are types in `contracts`; `plugin-sdk` re-exports
  them; `apps/plugin-host`, `fdash-wasm-host` and `fdash-job-runtime` implement them without `plugin-sdk`.
- Inside `apps/web`, only files under `src/infrastructure/` may use `fetch`, `WebSocket`,
  `localStorage` or other browser I/O APIs.
- Plugin server code must not import I/O built-ins (`node:fs`, `node:child_process`, `node:net`,
  `node:http(s)`, `node:worker_threads`), must not read env vars, OS paths or `process.cwd()`, and
  must not use native addons.
- Enforced by dependency-cruiser (`dependency-cruiser.config.mjs`) and Biome `noRestrictedImports` /
  `noRestrictedGlobals`; `tooling/architecture` holds tests proving each rule fails on a violation. The crates are
  checked by `rust-workspace.test.ts` there.

## Commands

- `pnpm check`: `tsc -b`, Biome (format and lint), ESLint (type-aware rules), dependency-cruiser,
  Knip, Vitest, the Rust workspace and the conformance suite. Must pass before every commit; keep it under 2 minutes.
  `tooling/check/run-check.mjs` runs the steps concurrently (ESLint, Vitest and Rust after `tsc -b`, conformance after
  Rust, the timing tests last and alone), prefixes their output with the step name and ends with a table of step times.
  It needs cargo, with the target `wasm32-unknown-unknown` and clang for the plugins in Rust (see `test:rust-plugins`).
- `pnpm check:rust`: the step `rust` of `pnpm check` alone: `cargo fmt --check`, clippy, `cargo test`; it
  answers at once while no Rust input changed since its last pass (docs/testing.md "Rust workspace"). CI runs its halves side by
  side (`node tooling/rust/check.mjs --part lints|tests`).
- `pnpm check:conformance`: the step `conformance` alone: the conformance suite without the plugin made from the
  template; it answers at once in the same way (docs/testing.md "Conformance suite").
- `pnpm test:rust-plugins`: lints and tests the plugins in Rust as built components (docs/testing.md). Not in
  `pnpm check`; CI runs it. It and `pnpm build` need Rust with the target `wasm32-unknown-unknown` and clang 16
  or newer (`node tooling/rust-plugins/build-plugins.mjs --fetch-clang` puts a pinned one into `node_modules/.cache`).
- `pnpm test:unit`, `test:web`, `test:node`, `test:process`, `test:perf`: one test suite
  (`docs/testing.md` "Test suites"); CI runs them as parallel jobs. Name a test that starts a
  process `*.process.test.ts`.
- `pnpm check:module-removal <name>`: proves a feature module can be removed (see "Features are
  modules"); run it after changing a module or its extension points; for a module with a part
  in the core it lints and tests the Rust workspace too.
- `pnpm size:core`: what the release build of the core consists of, by crate; `--compare` shows what grew (Windows,
  docs/releasing.md "When the core gets larger").
- `pnpm test:e2e`: Playwright in Chromium (desktop and one Android profile);
  `pnpm test:e2e:parallel` runs it in parts side by side on a larger machine (docs/testing.md).
- `pnpm test:e2e:desktop`: Playwright driving the Electron app (`xvfb-run -a` on Linux; with
  `FDASH_DESKTOP_EXECUTABLE` a packaged app; docs/testing.md "Desktop app").
- `pnpm --filter @fdash-app/desktop package:local <targets>`: build, stage and package the desktop
  app exactly as the release workflow does (`tooling/desktop/package-desktop.mjs`, with the
  AppImage size budget); `stage`, `package` and `start` are its single steps and the start from
  source (docs/releasing.md "Desktop line").
- `pnpm release:prepare <tag>`, `pnpm release:check-tag <tag>`, `pnpm release:notes <tag>`: turn "Unreleased" into a
  version, check a release tag against its version and changelog, preview the release notes (`tooling/release`,
  docs/releasing.md).
- `pnpm preview:screens`: draws the described screens of a plugin without fdash (docs/plugins.md "Looking at a screen").
- `pnpm icons`: regenerate the app and PWA icons from the logo (`tooling/icon`).
- `pnpm measure:plugin-memory`: resident memory of plugin host processes (needs `tsc -b`;
  docs/progress/m6-performance.md).
- `pnpm measure:startup`: median cold start of the core's release build to health, to the first 10,000-entry listing and
  to its first file drawn in the web app, against budgets (needs `tsc -b`, the web build and Chromium;
  docs/testing.md "Startup measurement"). Docker image checks: `tooling/docker/check-image.sh <image>`; deployment
  example: `deploy/verify.sh`.
- `pnpm build:rust`: the release build of the core for this machine (docs/releasing.md).
- `pnpm bench:core`: black-box core benchmark over the HTTP and WebSocket API, with memory and CPU of
  every core process, of the core's release build. Needs `tsc -b`; run under the heavy
  lock; docs/benchmarks.md. Not in
  `pnpm check`; `--smoke` runs in the process suite; `--compare a.json b.json` compares two results and
  `--matrix` compares cores in alternating rounds.
- `pnpm test:conformance`: the cases of `tooling/conformance` over HTTP and WebSocket against a started core. It
  builds the core and the plugins that the chosen cases start first (needs `tsc -b`; docs/testing.md "Conformance suite"). `--faults` runs those with killed jobs
  and bad disks instead. CI runs every case.
- `pnpm dev`: the core (built by cargo, again on every change) and the web dev server together.
- `pnpm gen:rust-contracts`: regenerate the Rust types, schema tables and vectors from the zod contracts;
  `pnpm check` fails while they are stale.
- `pnpm format`: apply Biome formatting.
- `pnpm api:update`: rewrites the fingerprints of the current API versions (`packages/contracts/api/`), refuses
  released ones; `--release <tag>` marks them as released and keeps the WebAssembly test plugin of that version beside them, `--notation` rewrites released files of which only the
  notation changed (docs/releasing.md, ADR-0048).
- `pnpm gen:plugin-runtime`: regenerate the plugin runtime types and schemas from `packages/contracts/wit`
  (ADR-0023); `pnpm check` fails while they are stale, or while a source names another version of the
  interface than `PLUGIN_API_VERSION` (`plugin-interface-version.test.ts`).

CI (docs/testing.md "CI") leaves out what passed before with the same content; on `main` everything runs from nothing. A push to
`dev`, `main` or `ci/<name>` starts it.

- A new job needs a row in `tooling/ci/src/gated-jobs.ts`, `record-pass` as its last step and its name in `needs` of the job `ci`.
- A path goes into `tooling/ci/src/areas.ts` only when nothing that ignores that area reads it.
- `FDASH_BUILT=1` makes the scripts take a core that is built already; they only check that its files are there.

## Coding conventions

- TypeScript `strict` plus `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`,
  `erasableSyntaxOnly` and `verbatimModuleSyntax`. No `any`. No non-null assertions outside tests.
- Relative imports use the `.ts` extension (rewritten on emit).
- Named exports only. One concept per file. Production `.ts`/`.tsx` files and e2e page objects
  stay within 300 lines (blank lines and comments not counted); split a longer file by meaning,
  never mechanically. Enforced by ESLint `max-lines`; tests, test support, in-memory fakes and the
  i18n dictionaries are exempt, each exemption with its reason in `eslint.config.mjs`.
- Expected failures are `Result` values; exceptions only for bugs.
- zod only at boundaries: transport, IPC, plugin RPC, reading stored JSON in the browser.
- Port interfaces of the core live in `rust/crates/application/src/ports/`; those only a module needs
  live in its `rules/`. Implementations are named after their
  technology (`LocalVfs`, `SqliteJobRepository`, `ChildProcessLauncher`).
- Time and ids are always injected (`Clock`, `IdGenerator`) so tests are deterministic.
- No synchronous calls (`readFileSync`, `existsSync`, `execSync`, `gzipSync`, `scryptSync`, ...) in the plugin host
  and the desktop app; startup code in `main.ts` and tests may use them. ESLint and `synchronous-calls.test.ts`
  enforce it. In the core, calls that block run on threads that may block (`PooledVfs`, the job's thread), never on
  those that serve requests.
- Structured logging with `jobId` and `pluginId` fields. Never log file contents or secrets.
- Every `eslint-disable`, `biome-ignore` or `@ts-expect-error` carries a reason; `@ts-ignore` is banned.
- Contract schemas avoid refinements, transforms and regex flags that do not convert to JSON Schema
  (`json-schema.test.ts` fails otherwise).
- A change of an API updates its fingerprint and version in the same change (`pnpm api:update`, ADR-0048), and a new
  route, event, plugin function or page call gets a behaviour case with it (docs/testing.md). A version of the plugin
  API is dropped by deleting its folder in `packages/contracts/api/` and its entry in `PLUGIN_API_VERSIONS`.
- A change to a stored shape adds a migration and a test that decodes the previous version.
  **Exception until the v1 release** (owner decision 2026-12-21): nothing is in use yet, so stored
  shapes (user JSON files, the SQLite schema) may change without migrations and stored data may be
  discarded. Bump the format's version; data in an older version is not migrated but moved aside
  (`*.old`, the SQLite file likewise) with a logged warning, and the server starts empty. At the
  v1 release all migrations collapse into one baseline version and the rule applies again.
- Licences (ADR-0030): every `package.json` carries its SPDX `license`: `AGPL-3.0-or-later`, except
  `contracts`, `plugin-sdk` and `fdash-plugin-sdk` (and `templates/plugin`), which are `Apache-2.0`
  and never depend on an AGPL package (`tooling/architecture/src/licenses.test.ts`). Contributors sign `CLA.md`.
- Tests that spawn processes write under `.test-tmp/` (the OS temp directory may be memory-backed).
  Vitest takes its number of workers from the machine (`testWorkers`: 3 on small ones and in CI, up
  to 8); `FDASH_TEST_WORKERS` overrides it when heavy runs share the machine.

## Rust core

The core in `rust/` ([plan](docs/progress/rust-plan.md), ADR-0021, ADR-0043) keeps the architecture above: its layers,
ports, contracts and process boundaries. The tests, the conformance suite (`tooling/conformance`) and the documents are
the specification. A rule visible from outside gets a conformance case.

- One crate per layer in `rust/crates/` and one per removable feature in `rust/modules/<name>/` (ADR-0056), with the layers as
  folders inside: `rules/` (no I/O), `wire.rs`, `api/`, `io/`, `worker/`. Only `fdash-server` depends on a module, no module on
  another, and nothing else names one. Who may depend on what is `RUST_CRATES` and `RUST_MODULES` in
  `tooling/architecture/src/rust-workspace.ts`, what a layer may name is `LAYERS` in `rust-layers.ts`. How to add one:
  `docs/architecture/core-modules.md`. Versions stand once, in `rust/Cargo.toml`. A new
  dependency needs a reason in the plan and its own commit.
- Every file in `rust/crates/` belongs to a domain (`rust-domains.ts`): files, settings, jobs, plugins or the shared base. A
  domain uses only those before it. The known exceptions are listed in `rust-domains.test.ts`; that list may only get shorter.
- One concept per file, named after it (`JobCoordinator`, `step_window.rs`), and the first line of every source file
  says what it is for (`//! ...`).
- Expected failures are `Result` values. No `unwrap`, `expect`, `panic!`, indexing or slicing that can panic
  outside tests. `unsafe` only in `fdash-os`, each block with a `SAFETY` comment.
- Files, processes, clock, random numbers and environment only through ports; clippy's
  `disallowed_methods` (`rust/clippy.toml`) lists the calls. The one place that implements a port expects
  the lint with a reason (`#[expect(..., reason = "...")]`; `#[allow]` is banned).
- Text from outside has the order and positions JavaScript gives it: UTF-16 units (the lengths in schemas
  are code points, as in zod). Messages are read and written with `Wire` of `fdash-contracts`, never serde. Numbers are written as
  JavaScript writes them.
- Wire types and schema tables in `contracts/src/generated/` and the vectors of the contracts in `rust/vectors/` are
  generated (`pnpm gen:rust-contracts`); change the zod schema, never the output. The files in
  `rust/vectors/fixed.sha256` say what the former TypeScript core answered and cannot be made again: when a rule changes on purpose,
  remove exactly the lines that contradict it, add an example test and update the checksum (`rust/vectors/README.md`).
- Files stay within 300 lines without blank lines, comments and test modules; generated files are exempt.

## Styling

- Styles live in the components: Tailwind utility classes in JSX (`cn()`, `cva` variants). No
  per-component or global style files; the only `.css` file is `packages/ui-kit/src/theme.css`,
  holding the Tailwind imports, `@theme` tokens and the html/body/#root base, never class selectors.
  Plugin pages are not the app: they link the SDK's `packages/plugin-sdk/page/fdash-page.css`
  (their shared base) and add their own rules in the page, never restyling its selectors.
- Design tokens are CSS variables named `--fd-*` (colours, fonts, spacing, radius, density). Use
  them through Tailwind utilities; never hard-code colours or sizes (`[13px]`, `[0.3rem]`,
  `[1em]`, `#fff`, `rgb(...)`) in class names: a width or padding is a token (`--fd-dialog-width`,
  `--fd-line-pad-y`).
- Colours come in two tiers in `theme.css`: the primitive palette (`--fd-palette-*`, the only
  colour literals) is used by `theme.css` alone; components use semantic tokens named by role
  (`--fd-header-bg`, `--fd-selected-fg`, `--fd-cursor-outline`), through utilities of the same
  name (`bg-header-bg`). A new colour need is a new semantic token, never a palette reference.
  Text tokens keep WCAG AA contrast on their surfaces in both themes
  (`tooling/architecture/src/theme-tokens.test.ts`).
- Density and theme switch with `data-input="fine"|"coarse"`, `data-density="compact"|"comfortable"`
  and `data-theme` on `UiRoot`, not with JavaScript conditions on sizes. Touch targets come from
  `--fd-hit-area` (44 px on coarse). Sizes JavaScript needs as numbers live in
  `ui-kit/src/density.ts`, compared with the tokens by a test.
- Runtime values are custom properties set inline (`style={{ "--offset": ... }}`); inline styles
  set nothing else (also not in the virtualised list).
- Apps build UI only from `ui-kit` primitives (`Button`, `IconButton`, `Modal`, `Menu`,
  `Toolbar`, `Splitter`, ...), never from raw `<button>`, `<dialog>` or `role="menu"`; a new kind
  of control is a new primitive. Radix is imported only in `packages/ui-kit`.
- An icon button inside a larger element (a tab's X, a job tile's Start, Retry or X) is the ui-kit
  `EmbeddedButton` in a host marked `EMBEDDED_HOST`: a small fixed footprint, a finger-sized
  target over the host's text, clipped by the host (`overflow: clip`) so it never reaches past it.
  No other file draws an X icon or sizes a hit-area overlay (`embedded-buttons.test.ts`).
- Enforced by `tooling/architecture/src/styling.test.ts`, `theme-tokens.test.ts`,
  `embedded-buttons.test.ts`, ESLint (raw
  `<button>`, `<dialog>`, `input type=button` and `role="menu"` are banned in apps/web) and
  dependency-cruiser (`radix-only-in-ui-kit`, proven in `rules.test.ts`).

## Component API

- ui-kit props and item types use one naming convention: `label` is the accessible name (and the
  tooltip), `text` the visible text where it differs, `id` an item's id, `onSelect(id)` (or
  `onAction(..., id)`) the choice of an item. `title` is only a visible heading that names its
  region (a dialog, a sheet, a section, a column). ui-kit knows no commands: no `commandId`;
  apps/web maps command ids to item ids. One model per kind of thing (the jobs UI's buttons are
  all `TileAction`).
- Enforced by `tooling/architecture/src/component-api.test.ts` (a TypeScript AST scan of ui-kit's
  exported types; the allowed `title`, `name` and `key` fields are listed with reasons).

## Features are modules

Optional features (type to filter is the first) are modules, so each can be changed, switched off
or removed in one place (owner decision 2026-12-21, ADR-0031;
`docs/architecture/modules.md`). Core or feature: a part is core when the app is not a working file manager without it
or other parts depend on it (extended in the core, with an ADR); anything else is a feature. ADR-0031
lists the approved split.

- One folder per side: `packages/web-core/src/modules/<name>/` (pure logic, commands, default keys,
  action bar entries) and `apps/web/src/modules/<name>/` (its state, UI and strings), plus
  `packages/contracts/src/modules/<name>/` when it keeps per-user data (its `defineUserData`
  declaration for the core's generic store, ADR-0032). The core's part is one crate
  `rust/modules/<name>/` with one entry in `MODULES` (`server/src/modules.rs`), and its routes and wire types are in the
  contracts folder; a use case option and one function need no crate. Nothing else holds feature code.
- Other code imports a module only through its `index.ts` (dependency-cruiser `module-entry-only`
  and `modules-isolated`).
- It is wired in at one place per side: its line in `modules/registry.ts`, which in web-core also
  holds its `enabled` flag. Switched off, it contributes nothing: no commands, keys, action bar
  entries, UI or reaction to typing.
- The shell and the layouts offer generic extension points (commands, typed text, a listing
  narrowing, a panel footer slot, strings), never props or branches for one feature.
- Removing it is deleting its folders, its registry lines, its e2e specs (`e2e/*-<name>.spec.ts`) and page objects
  (`e2e/pages/<name>-*.ts`), and its conformance cases and harness files (`<name>*.ts`);
  `pnpm check:module-removal <name>` proves the rest still builds and passes. Tests outside the
  module never name its commands or ids.

## Layout and input

- One place decides the layout: `AppShell` renders the composition that `LAYOUTS`
  (`apps/web/src/ui/layouts/layouts.ts`) maps the layout to. Each layout is a complete composition
  in its own folder under `ui/layouts/` with its own header, panels and bottom bar; a new layout is
  a new composition plus one entry in `LAYOUTS`. A window with one detached tab (`window.html`) is not a
  layout: it has a root of its own, `ui/detached-shell.tsx`.
- What a tab shows is a kind (folder, viewer, page; ADR-0038): `packages/web-core/src/tab-kinds/` holds its
  logic, `apps/web/src/tab-kinds/` its view. Only these folders read a tab's `kindId` and `kindData`; other
  code asks through their functions. A new kind is a new folder on both sides plus its registry line.
- Plugin pages are drawn only in the frame layer (`apps/web/src/features/frames/`), beside the layout: an
  iframe that moves in the document loads again.
- No other component branches on the layout or on the input type to render differently: no
  `layout` props, no comparisons with `"single"`/`"dual"` or `"coarse"`/`"fine"`. Layout-dependent
  behaviour is decided in web-core (commands get the layout in their context); input changes
  styles through `fine:`/`coarse:` tokens, and where it changes the element or a number the choice
  sits in one ui-kit primitive (`Modal`, `Menu`, `FileList`).
- The input is decided once, by web-core `decideInput` (type `InputMode`, never `"fine" | "coarse"`
  spelt out); what depends on it is one web-core function (`renameUi`, `needsTouchLayout`) or one
  ui-kit primitive. apps/web shows every modal view with `Modal` (a sheet on coarse input, a dialog
  on fine), never `Dialog` or `Sheet` directly, unless listed with a reason in `DIALOG_ALLOW_LIST`.
- What headers, bars and menus offer is data from web-core (`functionKeyItems`, `actionBarItems`,
  `menuEntries` with shortcut hints from the keymap, the header's app menu `app` among them);
  components draw it and run commands by id. Never pass a literal array as the `items` of `Menu`.
- On fine input menus are popups at the pointer or their anchor element, never centred dialogs; on
  coarse input a bottom sheet. The choice sits only in the ui-kit `Menu`.
- Mouse behaviour in file lists is the web-core pointer policy (`listing/pointer-policy.ts`, device
  setting "Mouse selection"), not conditions in components.
- Enforced by `tooling/architecture/src/layout-selection.test.ts` (allow-lists with reasons) and
  ESLint (literal `Menu` items in apps/web, proven in `menu-items.test.ts`); `tab-kinds.test.ts` enforces
  the tab kinds.

## Testing

UI tests (brief 15.2, `docs/testing.md`):

- Find elements by role and accessible name (`getByRole`, `getByLabel`); use `data-testid` only where
  an element has no meaningful role or name. Never CSS classes, DOM structure, XPath, component names
  or texts that are not an accessible name (lint-enforced).
- `data-testid` values are kebab-case by meaning and listed in `docs/testing.md`; change that file in
  the same commit as any added, renamed or removed `data-testid` (a test enforces it).
- End-to-end specs use only page objects from `e2e/pages/`; selectors live only there.
- Tests run in English. A missing role or name is an accessibility bug: fix it instead of adding a
  `data-testid`.
- End-to-end tests never wait for real time or an animation (owner decision 2026-12-22): motion is
  off, holds and delays move the page's clock (`page.clock.runFor`), waits are for a state; no
  `waitForTimeout` or timers in e2e code (lint-enforced; docs/testing.md "Time and motion").

Every layer has tests as described in brief section 15.2: examples, vectors and property tests for `fdash-domain`;
in-memory adapters for every use case in `fdash-application`; real temp directories and a real SQLite file
for `fdash-adapters`; real processes in the conformance suite, with killed jobs and bad disks; Playwright for end-to-end
flows. Tests assert behaviour, never only that code runs.
