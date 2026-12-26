# Architecture

Overview of fdash's structure and rules, kept in sync with the code: the processes, the packages
and their dependencies, the request path, the boundaries and conventions. Each topic's details
(how a part works, its files and decisions) live in its own file under
[`docs/architecture/`](architecture/), linked below. Update the overview when the structure or a
rule changes and the topic file when a part's details change, in the same change as the code. The
target design is `brief.md`; the current state is `docs/progress/STATUS.md`. A test keeps this
overview small (`tooling/architecture/src/architecture-doc.test.ts`): new details go into a topic
file, not here.

## Processes

```
browser ──HTTP /api/v1──▶ server (fdash-server)       one process, the only writer of SQLite and JSON state
                            │  composition/: configuration, adapters, wiring, timers, the end
                            │  CoreApi (fdash-core-api): validation, identity, DTOs, errors, event protocol
                            │  HTTP and WebSocket transport (thin, axum and hyper): headers, CSRF, statuses, frames
                            ├─MessageTransport──▶ worker (fdash-server --fdash-job=<id>)  one per running job
                            │                       └─MessageTransport──▶ plugin sandbox  only when the plan needs plugin code
                            └─MessageTransport──▶ plugin host (apps/plugin-host, Node, --permission)  one per plugin
```

- The core is one Rust executable (ADR-0021, ADR-0040): server, job worker and the core of the desktop app are
  modes of it. Plugin hosts and plugin sandboxes run `apps/plugin-host` in Node.
- The desktop app runs the same core as a child process of Electron's main process and opens no port
  ([Desktop app](architecture/desktop.md)). Between the main process and its windows it uses Electron message
  ports behind `ChannelPort`, the one decided exception to the next point (ADR-0014 amendment).
- Every process link is a `MessageTransport` (ADR-0014): the child's stdin and stdout carry JSON messages,
  validated on both sides, and binary streams, in the frames of `packages/contracts/src/ipc/link-frames.ts`;
  stderr is the log. Limits, slow readers and broken links: [Processes](architecture/rust-processes.md).
  `ipc-boundary.test.ts` forbids `process.send` and similar in TypeScript, and Electron IPC (`ipcMain`,
  `ipcRenderer`, `MessageChannelMain`) outside the desktop files that implement `ChannelPort`; in Rust clippy
  allows starting a process only in `fdash-os`.
- Children are started by `ChildProcessLauncher` with an explicit environment, in a process group of their own on
  POSIX and a job object on Windows, so that what they started ends with them. A worker ends with its link (ADR-0002).
- Plugin hosts and plugin sandboxes run under the Node permission model (ADR-0003, ADR-0013). File
  content never goes through JSON messages: on-disk copies happen inside the worker, downloads and
  uploads stream over HTTP, plugin pages use capability URLs.
- `writeFile` content (P-13): plan DTOs (`PlanSchema`, so `GET /plans/:id`, plugin command
  previews, `JobDto.plan`, every `job.updated` event and the worker's `start`) carry only `size` and
  `sha256`. The server names one binary stream per `writeFile` operation in `start` (`writeFileStreams`) and
  sends the bytes after it; the worker waits for them (`receive_write_file_contents`), and `plan_from_dto`
  checks size and digest before anything runs. The stored `plan_json` column keeps the content, so an
  interrupted job resumes. `plans.maxWriteFileKilobytes` is at most 1024, since a plugin's plan reaches the
  core in a JSON message.

## Packages and dependencies

Dependencies point inwards. Between the crates `RUST_CRATES` (`tooling/architecture/src/rust-workspace.ts`) and its
test enforce it, between the packages dependency-cruiser, with one generated violation test per forbidden pair or
category.

| Crate (`rust/crates/`) | Role                                                                                                    |
| ---------------------- | ------------------------------------------------------------------------------------------------------- |
| `fdash-json`           | JSON values, read and written as JavaScript does.                                                       |
| `fdash-domain`         | Entities, value objects, domain services and errors; pure.                                              |
| `fdash-contracts`      | Wire types and schema tables generated from the zod schemas, their checks, the frames of process links. |
| `fdash-application`    | Use cases, ports (traits), `JobCoordinator`; no I/O.                                                    |
| `fdash-core-api`       | Transport-neutral core API: routes, validation, identity, DTOs, errors, events, stream routes; `wire`.  |
| `fdash-os`             | Calls of the operating system for files and processes; the only crate with `unsafe`.                    |
| `fdash-adapters`       | Implementations of the application ports.                                                               |
| `fdash-job-runtime`    | Code run inside worker processes.                                                                       |
| `fdash-wasm-host`      | Runs and compiles WebAssembly plugins in wasmtime (ADR-0042).                                           |
| `fdash-server`         | The executable: composition, HTTP and WebSocket transport, desktop core, worker, WebAssembly plugins.   |

A feature of the core that can be removed is a crate of its own in `rust/modules/<name>/` (ADR-0056), with the layers as folders inside:
`rules/` (rules, use cases and ports; no I/O), `wire.rs`, `api/` and `io/`. Only `fdash-server` depends on it. So far that is
`fdash-plugin-repositories`. How one is built and wired in: [Modules of the core](architecture/core-modules.md).

The files of the crates above belong to domains too: files, settings, jobs, plugins, and what all of them share. `rust-domains.ts` beside
`RUST_CRATES` says which file belongs where and which domain may use which. The places that break it are listed in its test, and the
list may only get shorter.

| Package            | Role                                                                                                           |
| ------------------ | -------------------------------------------------------------------------------------------------------------- |
| `contracts`        | zod schemas for every wire format (HTTP, WebSocket, IPC, plugin RPC, manifest, `fdash.yaml`); the Rust source. |
| `plugin-sdk`       | Public semver API for plugin authors (`server`, `web`, `testing`).                                             |
| `web-core`         | Frontend model and logic without React.                                                                        |
| `ui-kit`           | Presentational React components, props in and events out.                                                      |
| `apps/plugin-host` | Entry point of plugin hosts and plugin sandboxes, in Node.                                                     |
| `apps/desktop`     | Electron desktop app: main process and preload; it starts the core and relays to it.                           |
| `apps/web`         | React SPA: UI, feature modules and browser adapters (`infrastructure/`).                                       |

What each crate and package contains in detail: [architecture/packages.md](architecture/packages.md).

## Request path (example: list roots; a listing goes the same way)

1. `RootsView` (React) asks `CoreClient.listRoots()` through TanStack Query.
2. The client's derived `listRoots` call (`routeCalls`, one method per JSON route of the `routes`
   table) calls `GET /api/v1/roots` and validates the body with `routes.listRoots.response`.
3. `match_route` (`fdash-core-api`) finds the route. The HTTP layer checks CSRF and Origin for mutating routes and
   hands the request to `CoreApi`, which validates it against the contract, resolves the identity
   (`IdentityProvider`), calls the use case `ListRoots` and maps domain `Root` to `RootDto`. The HTTP layer
   only turns the outcome into a status and a body. Answers are checked against the contract in debug
   builds and with `FDASH_VALIDATE_RESPONSES=1`.
4. `ListRoots` reads `RootRegistry`; `LocalRootRegistry` holds roots from configuration. OS paths
   never leave the adapter.
5. A listing (`GET /fs/list?path=<encodeQuery of the text form, /media/a/b>`) is parsed strictly
   (canonical text form only), then `ListDirectory` asks the `AccessPolicy`,
   resolves the provider through `RootResolver` and `LocalVfs` lists the open folder. The app itself takes
   the same entries in parts ([listings](architecture/listings.md)). File
   content is the only response that is not JSON: it streams from the provider straight into the
   HTTP response, opened only when the body is read.

## Boundaries and conventions

- Workspace packages export TypeScript source under the `@fdash-app/source` condition (Vitest, Vite,
  `node --conditions=@fdash-app/source` in development) and compiled `dist` for production (ADR-0009).
- `web-core` compiles with `lib: es2024` and no host types, so any use of a host API is a compile error. In Rust
  clippy's `disallowed_methods` (`rust/clippy.toml`) forbids files, processes, clock, random numbers and
  environment outside the ports.
- Errors: domain `Result` values inside the core; the core API turns them into the contracts'
  error bodies (`ApiErrors`, transport-neutral codes) and one table (`status_of`) maps error codes to
  HTTP statuses.
- Transports (OQ-3 A): everything that is not HTTP-specific lives in `fdash-core-api`, the stream routes with their
  ranges and headers too. A second transport, such as the desktop app's link (brief 14), is an adapter only: it
  builds requests for `CoreApi` from its messages, moves bytes over binary streams, never in a JSON message
  (ADR-0014), and opens an `EventSession` per client. It needs no local port.
- Every HTTP response carries `x-fdash-api-version` and `x-fdash-build`; the client reloads on an
  incompatible API major version (ADR-0015).
- Mutating routes accept `Idempotency-Key`; the core API replays the stored outcome of a repeat
  (ADR-0017). Every use case checks `AccessPolicy` (ADR-0016); the core API's tests run every route
  under a deny-all policy (`tests/api/dispatcher.rs`), and each module of the core its own (`route_problems`).
- Paths cross HTTP as structured DTOs in bodies and as escaped text in query strings; mapping is in
  `fdash-core-api` (`mapping/`, `wire/`).
- Mutating HTTP routes require `X-Fdash: 1` and a matching `Origin` (the full origin of
  `server.publicUrl`, or the `Host` header when unset). `/health` resolves no identity.
- Content-Security-Policies (brief 12, m6-plan item 9) live in one file,
  `rust/crates/core-api/src/streams/security_headers.rs`, one per kind of response: `APP_CSP` for
  every file of the web app and the SPA fallback (`default-src 'self'`, scripts only from the
  app's files, no inline script or `eval`, `<style>` elements allowed for Radix's scroll lock,
  `frame-ancestors 'none'`); `FILE_CONTENT_CSP` for user file content (`sandbox`, nothing runs);
  `PLUGIN_PAGE_CSP` for plugin page files (`sandbox allow-scripts`, own files only); and
  `DEFAULT_CSP` (allows nothing) for every other answer. The Vite dev server has its own relaxed policy (`apps/web/vite.config.ts`, inline React
  Refresh preamble and the hot reload socket), in development only. The e2e suite runs every test
  under the production policy and fails on any reported violation (the `csp` fixture).
- Upload limits (m6-plan item 10): `uploads.maxFileMegabytes` reaches the client in `GET /me`
  (`limits.maxUploadFileBytes`, API 5.4.0), which refuses a larger file before sending. The server
  enforces it in `UploadFile`: a `Content-Length` over the limit is refused before anything is
  written; a stream that passes it is cut off and its temporary file removed (`VALIDATION_ERROR`,
  reason `tooLarge`). A file of an upload job must be exactly its announced size: a request length
  or a stream that differs is `sizeMismatch`. What is left of a refused body is read only up to
  `REFUSED_BODY_DRAIN_BYTES` (1 MiB), then the connection is closed.
- Tests write scratch files under `.test-tmp/` in the repository, not the OS temp directory (which can
  be memory-backed).

## UI tests

End-to-end specs use page objects in `e2e/pages/` only; selectors are roles, accessible names and
documented `data-testid` values (`docs/testing.md`), enforced by ESLint and a registry test.
`desktop-*` specs run on the desktop profile, `mobile-*` specs on the Android profile with real
touch input over CDP.

## Build and delivery

- `pnpm check`: `tsc -b`, Biome, ESLint (type-aware rules), dependency-cruiser, Knip, Vitest, and
  the Rust workspace `rust/` when it changed
  (budget 2 minutes; 58 s on the workstation, 89 s in a Linux container there, 2026-12-23).
- `pnpm test:e2e`: Playwright, Chromium desktop and Pixel 7 profiles, against the server started from
  source serving the built SPA.
- `pnpm build`: `tsc -b` then Vite for the web app.
- `Dockerfile`: multi-stage on `node:26-slim` (Debian, glibc). One stage builds the core in Rust
  with the licence texts of its crates; the next installs the workspace, compiles the plugin host
  (`tsc -b apps/plugin-host`), builds the web bundle and the built-in plugins, then stages the runtime files with
  `tooling/docker/stage-runtime.mjs` ("Runtime bundles" below). The staging copies the root `LICENSE` and `THIRD-PARTY-NOTICES.md`, the web bundle's
  `THIRD-PARTY-LICENSES.md` (Vite `build.license`), every plugin page's licence file and the
  `dist/licenses` of the plugins in Rust (their crates, and libwebp of the renditions plugin), writes the licences of the bundled npm packages into
  `THIRD-PARTY-LICENSES.md` and ends with `node tooling/release/src/cli.ts check-stage`
  (`tooling/release/src/staged-tree.ts`, `staged-shape.ts`): it fails when the tree has 500 files
  or more, is over its size budget, holds a link or a `node_modules` folder, lacks the core, the
  plugin host or a licence text, holds a part of the removed Node core, or when the web build's id (`apps/web/dist/build.json`, from `VITE_FDASH_BUILD`) differs from the core version
  (`--core-version`, the image's `FDASH_VERSION`, the desktop's root version), so a packaged
  app never suggests a reload against its own core. The runtime stage copies only that folder
  (44 MB on the `node:26-slim` base), listens on `0.0.0.0:8080`, sets `NODE_ENV=production` and has a health check on
  `/api/v1/health` with node's `fetch` (start period 30 s, start interval 1 s; a start takes about
  1.5 s).
- **Runtime bundles** (ADR-0009 amendment). What ships beside the core's executable, in the image and in the desktop app, is one
  ES module per process of Node instead of a `node_modules` tree: `tooling/docker/bundle-runtime.mjs`
  bundles the `tsc` output of each entry (the plugin host, the desktop app's main process)
  with its workspace and npm packages (Rolldown, the bundler inside Vite), not minified. Every entry
  stays its own file at the path `tsc` gives it, because the core starts the plugin
  host by path and grants plugin
  processes read access to the application folder (`hostReadPaths`). Files stay files where code
  reads them at run time: the web build, the built-in plugins and their WebAssembly modules and the
  Electron preload. Development, tests and `pnpm dev` run the unbundled
  code (`pnpm dev`: the core from cargo's debug build, `tooling/dev`); the conformance case `bundled-host` runs a JavaScript plugin in the bundled host
  with nothing else readable, and a WebAssembly one beside it, `check-image.sh` covers the core and the bundled host in the image,
  and the desktop end-to-end test runs against a packaged app. A process of Node ships only the npm
  packages it uses: every import of its entry is in its bundle and loaded at each start, so
  `runtime-bundles.process.test.ts` lists what each one may hold. Sizes, startup and memory:
  docs/progress/m6-performance.md "Runtime bundles".
- Container user (brief 12, 13): `tooling/docker/entrypoint.sh` starts as root only to give the
  configuration folder to `PUID:PGID` (default 1000, the image's `node` user; only entries that do
  not belong to them; never the data roots) and then drops root with `setpriv` (no capabilities,
  no new privileges). Started with `--user` it runs the server unchanged. Workers and plugin hosts
  are started by the server and inherit the user. The server is the main process: SIGTERM stops
  the running jobs (their workers get 2 s, their last steps are saved), closes HTTP, mounts and
  plugin hosts and exits with 0; the jobs are interrupted and can be resumed at the next start.
- The image runs with a read-only root filesystem (`read_only: true`, `tmpfs: /tmp`): fdash writes
  only to `/config` and its roots.
- `.dockerignore` keeps the build context to the workspace sources: no `e2e`, `docs`, `deploy`,
  `spikes`, test output, preview data, `.env` files or keys.
- `deploy/`: the deployment example of the README (Caddy, Authelia forward authentication, fdash
  only on the `backend` network) and `deploy/verify.sh`, which builds the image and checks the stack
  end to end under a test domain.
- CI (`.github/workflows/ci.yml`; docs/testing.md "CI"): `tooling/ci` decides what a run may leave out, because it passed before
  with the same content, and whether the run passed. Check, audit, test suites, timing tests, startup measurement
  (`pnpm measure:startup`, docs/testing.md "Startup measurement"), e2e; Docker build, build id check
  and `tooling/docker/check-image.sh` (size budget, the licence texts in the image, hardened start with PUID/PGID and with `--user`,
  owner of written files, clean `docker stop`).
- Core benchmark (`tooling/bench`, `pnpm bench:core`, docs/benchmarks.md): drives a core only
  through the contracts (HTTP, WebSocket), by default the release build, and samples the
  memory and CPU of every process of its tree (Linux `/proc`, Windows a job object), so a different core implementation (ADR-0021) is measured unchanged; not a CI
  job, its smoke mode runs in the process suite.
- Releases (`.github/workflows/release.yml`, `docs/releasing.md`): a pushed `v<version>` tag builds
  and checks the image, then creates a draft release with notes from `tooling/release` (Node
  built-ins only: the tag against the root `package.json` version, the section of the version in
  `CHANGELOG.md`, the API version, the image names). Publishing the draft builds amd64
  and arm64 and pushes Docker Hub `damson/fdash` and GHCR `ghcr.io/fdash-app/fdash`. The root
  `package.json` `version` is the server line's release version; the image gets it as
  `FDASH_VERSION`. A pushed `desktop-v<version>` tag builds the desktop app (docs/releasing.md "Desktop line").

## Topics

- [Current state (M6: hardening and release)](architecture/milestones.md): What each milestone added, M1 to M6 (the current state is `docs/progress/STATUS.md`).
- [Features are modules](architecture/modules.md): Optional features as modules: the folders per side, the registries and `enabled` flags, the extension points the shell offers (commands, typed text, listing narrowing, footer slots, places sections, strings, manifest members) and how each module uses them; ADR-0031 and ADR-0032.
- [Modules of the core](architecture/core-modules.md): a feature's crate in `rust/modules/`, its layers, and what to do for a new one (ADR-0056).
- [Plugin lifecycle and restart](architecture/plugin-lifecycle.md): Staged install, upgrade and removal (`PluginPackageManager`), immediate enable and disable, and the controlled restart that applies staged changes (ADR-0012).
- [Plugin manager and plugin hosts (M5, layer 1)](architecture/plugin-hosts.md): Discovery of manifests, activation, one plugin host process per active plugin, its sandbox, crash limits and the handshake (ADR-0003, ADR-0013, ADR-0020).
- [Plugin commands and tasks (M5, layer 3)](architecture/plugin-commands.md): Plugin commands, their answers (message, task, plan, form, page), `pluginTask` jobs in plugin sandboxes, forms, settings and columns.
- [Building, packaging and testing plugins (M5, layer 7)](architecture/plugin-build.md): How every plugin is built with Vite, packed into a `.fdplug` and tested with the SDK's harness (ADR-0035).
- [Mounted roots and plugin operations](architecture/mounted-roots.md): Archives opened as folders (mounted roots in structured paths, ADR-0004), VFS providers in plugins and plugin operations that produce plans.
- [Downloads of folders and selections (ADR-0033)](architecture/folder-downloads.md): Folders and selections downloaded as one file a plugin operation packs while the browser receives it (ADR-0033).
- [Renditions and the content probe (ADR-0034, phase 1)](architecture/renditions.md): `POST /fs/hints`: the content probe and renditions (thumbnails, ThumbHash), the rendition cache and signed rendition URLs (ADR-0034).
- [Listings of folders (ADR-0057)](architecture/listings.md): How a folder of any size reaches the app in parts, how an unchanged one is told, and compression over HTTP.
- [The text viewer](architecture/text-viewer.md): How the built-in viewer shows a text file of any size: the window, its bar, encodings, selection.
- [Scans of text files (ADR-0051)](architecture/text-scans.md): Line numbers and search in a large text file for a plugin page: a process for each scan, the line index, the token and the two streaming routes.
- [Plugin pages and viewers (M5, layer 5)](architecture/plugin-pages.md): Plugin pages and viewers in sandboxed frames: asset serving, the frame host and its calls, capability URLs and the viewer rules (brief 8.7).
- [Tabs in windows of their own](architecture/detached-windows.md): Moving the tab of a viewer or a plugin to its own window and back: who owns the tab, what goes along, the messages, `window.html` and Electron (ADR-0038).
- [Described screens](architecture/described-screens.md): Screens of plugins that fdash draws from a description, without a web page (ADR-0050): the parts, the messages, the layer that knows no framework, the drawing, and what a drawing in another framework has to do. [How the notation was chosen](architecture/described-screens-notation.md).
- [Plugin runtime interface (M5)](architecture/plugin-runtime.md): The plugin runtime interface defined once in WIT (`packages/contracts/wit`, ADR-0023) and the generated types and schemas.
- [WebAssembly plugins (M5, layer 8)](architecture/wasm-plugins.md): Plugins built as WebAssembly components, run by the same plugin host (ADR-0037).
- [File jobs](architecture/file-jobs.md): How copies, moves and resumed jobs never lose a file: identities of items, open folders, steps recorded before they begin, groups of steps synced before a source is removed, disks that hang or sleep.
- [Settings](architecture/settings.md): The settings window, its rows as data, Everywhere and Phone, saving at once and the search (ADR-0053).
- [Stored state](architecture/stored-state.md): Stored formats: versioned JSON state files, user settings with revisions, the generic per-user data store, the SQLite schema and the retention rules (ADR-0018, ADR-0019, ADR-0032).
- [PWA (M4)](architecture/pwa.md): The generated web app manifest, the service worker, installation, share target and updates (OQ-9).
- [Addresses and browser history (M4)](architecture/addresses.md): The address of the active tab's folder and Back and Forward over the folder changes of all tabs (brief 11.12).
- [Layouts (M4)](architecture/layouts.md): The dual and single layouts, the one selection point (`AppShell`, `LAYOUTS`), panels, tabs, the pager, drawers, menus, the action bar, the status line, jobs and input handling.
- [Styling (M4)](architecture/styling.md): Styles in components (Tailwind utilities, `cva`), design tokens (`--fd-*`, palette and semantic tiers), density and themes, ui-kit primitives and the checks that hold them.
- [Accessibility (M6 item 11)](architecture/accessibility.md): WCAG 2.2 AA: the focus indicator, names, roles, live regions, contrast and forced colours (brief 11.10).
- [Desktop app (desktop-v0.1.0, ADR-0006)](architecture/desktop.md): The Electron app: the same core as a child process, the same web build over message ports and the `fdash:` scheme, its windows, permissions, logs and packaging (ADR-0006).
- [Packages: what each contains](architecture/packages.md): the detailed contents of every crate and package, the start and end of the core, and its HTTP transport (ADR-0040).
- [Processes](architecture/rust-processes.md): The link to workers and plugin processes over stdin and stdout, what a broken link does, and which part is where (ADR-0014).
