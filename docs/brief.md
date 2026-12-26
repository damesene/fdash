# fdash: Implementation Brief (v1)

**Audience:** an AI coding agent or developer starting from an empty repository with no prior context.
**Status:** approved plan, 2026-12-19. Revised 2026-12-19 after the phase A review (English-only UI, Chromium-only end-to-end tests, Biome plus type-aware ESLint, Knip, `server.host`, job coordination in the application layer); see `docs/decisions-log.md`. Updated 2026-12-22 to every decision the owner approved since (owner decision, decisions-log 2026-12-22); see "Changes since approval" below.
**Language:** code, comments, documentation and commit messages are in English. The UI ships in English only (all strings still go through i18next, so languages can be added later).

## Changes since approval

Each change is also marked in place with its source in parentheses: an ADR, a `docs/decisions-log.md` date, an open question (`docs/progress/open-questions.md`, OQ-n) or a STATUS row (`docs/progress/STATUS.md`, C-n). Oldest first, newest last.

1. 2026-12-19, phase A review (decisions-log 2026-12-19, ADR-0007): English-only UI, Chromium-only end-to-end tests, Biome plus type-aware ESLint, Knip, `server.host`, job coordination in the application layer (header, 3, 6.1, 7.1, 12, 13, 15).
2. 2026-12-19: plugin install, upgrade and removal take effect after a controlled restart (decisions-log 2026-12-19, ADR-0012): 1.2, 8.4, 9, 11.11, 13, 15.2, 16.
3. 2026-12-19: UI test selector rules and page objects (decisions-log 2026-12-19): 15.2, 15.3.
4. 2026-12-19: archive plugins supported from the foundation, plugin UI as plain HTML in sandboxed iframes (decisions-log 2026-12-19, ADR-0003, ADR-0004): 1.3, 4.1, 5, 6, 7, 8, 9, 10.4, 11, 14.1, 15.2, 16.
5. 2026-12-19: owner additions A1 to A3, B3, C1 to C5, D1 to D3 (ADR-0004, ADR-0013 to ADR-0020): 4.1, 5, 6, 7, 8.5, 8.7, 9, 10, 12, 15, 16.
6. 2026-12-19: storage formats belong to `adapters-node` (decisions-log 2026-12-19): 2 item 6.
7. 2026-12-20, delegated decisions (decisions-log 2026-12-20): an own contract-driven route layer instead of `fastify-type-provider-zod` (OQ-1, ADR-0008) and `tsc -b` instead of tsup (OQ-2, ADR-0009): 3, 9; the `adapters-node` `server` entry (C-17): 4.1; partial files removed by a cleanup worker after startup (C-44): 7.4; `plans.maxWriteFileKilobytes` (C-5): 13; WebSocket `seq` per connection (C-41), state reload on a new start id (C-40), `job.removed` (C-42), uploads remember only successes under an idempotency key (C-46): 9; two-call plugin install (OQ-4): 9; `pluginVersion` on plugin tasks (OQ-5): 5.4, 8.4.
8. 2026-12-20, owner decisions of M4: Unix-like path text form (5.1, ADR-0004 amendment), addresses and browser history (11.12), workspace restore (10.5), icons on every action and the keyboard shortcuts page (11.4), clipboard drafts waiting with the jobs, Copy to and Move to removed, mouse drag and drop, dropped uploads (11.5), Total Commander mouse, parent row, cursor, splitter, bookmark hotlist (11.6), phone selection, action bar and row sizes (11.7); styling in components with two-tier colour tokens and one layout selection point (15.3).
9. 2026-12-20: file types and icons as a declarative plugin capability (OQ-7): 8.1, 8.6, 16.
10. 2026-12-21, owner decisions: the jobs row, status lines, cards and lingering chips, structured job labels, Start, every waiting job consumed by its first Start (5.4, 9, 11.5, 11.6, 11.7); jobs that wait for Start as plugin operations and the `createDraft` action (ADR-0027: 5.4, 6.2, 8.5, 9); the one-row header, app menu and title bar (11.6, 11.7, 11.9, ADR-0028); upload jobs (5.4, 5.5, 6.2, 9, 10.4, 11.5, ADR-0029); phone drag and drop and the left edge swipe (11.5, 11.7); type to filter and `*` (9, 11.4, 11.6); the right-button setting (11.6); command categories (8.6, 11.6); tab strips as ARIA tab lists (11.10).
11. 2026-12-21: plugin server code in JavaScript and as WebAssembly components behind one WIT-defined interface (OQ-6): 3, 8.2, 8.5, 14.1; host-provided compute capabilities later (decisions-log 2026-12-21): 14.1, 16.
12. 2026-12-21: Retry of a failed job as a new job, Clear finished, missing paths opened with their error and `GET /fs/parse`, job times on rows, the reload message, tab names, the cursor after a deletion, the bookmark icon, plugin commands on the action bar, About (decisions-log 2026-12-21): 5.4, 6.2, 9, 10.3, 11.6, 11.7, 11.12, 16.
13. 2026-12-21: no migrations until the v1 release (decisions-log 2026-12-21): 10.
14. 2026-12-21: licences (ADR-0030): 15.3.
15. 2026-12-21: one Docker image, release lines and versions, draft releases, `v0.9.0` and `desktop-v0.1.0`, M6 prepared in parallel with M5 (decisions-log 2026-12-21): 1.3, 13, 14, 16.
16. 2026-12-21: a built-in zip archive plugin (STATUS "Owner requests during M5"): 1.3, 8.12, 16.
17. 2026-12-21: features are modules (ADR-0031; amended by OQ-8 and OQ-9 on 2026-12-22): 4.1, 11.1, 11.6, 11.9, 15.1, 16.
18. 2026-12-21: a generic per-user data store, tab sets on it (ADR-0032): 6.1, 6.2, 9, 10.2.
19. 2026-12-21: folder and selection download through a plugin's pack operation (ADR-0033): 1.2, 1.3, 5.4, 5.5, 6.2, 8.1, 8.5, 8.6, 9, 10.4, 11.1, 16.
20. 2026-12-22: several viewers and the default viewer, tap or Enter opens it or "Open with…", bookmarks and action bar settings reordered by drag handles (decisions-log 2026-12-22): 8.6, 11.4, 11.7.
21. 2026-12-22: the read-only "File types" overview (OQ-11), viewers report the file they show (OQ-12), `ctx.platform` waits for the desktop work (OQ-13): 8.6, 8.7, 14.1, 16.
22. 2026-12-22: renditions (thumbnails) and ThumbHash placeholders from plugins, phase 1 before the 0.9 release (ADR-0034): 1.3, 8.1, 8.5, 8.6, 8.7, 9, 10.3, 11.6, 11.7, 13, 16.
23. 2026-12-22, backlog decided under owner delegation (decisions-log 2026-12-22): ADR-0021 (Rust core path kept open, not taken), ADR-0023 (WIT conventions), ADR-0024 (plugin tasks in a sandbox of the worker; supersedes ADR-0010), ADR-0025 (when clauses in `contracts`, command variants), ADR-0026 (plugin command icons and badge) accepted, ADR-0028 and ADR-0029 recorded as the owner's decisions, and every STATUS "To confirm afterwards" row up to C-118 confirmed: 5.4 (cleared or expired drafts are deleted, C-51), 8.1 (plugin task row), 8.6 (command icons, variants, when clauses), 9 (`POST /plugins` raw body, C-106), 11.1, 11.4, 15.2.
24. 2026-12-22: the transport-neutral core API in a new package `packages/core-api` (OQ-3 A, owner 2026-12-22): `createCore`, a dispatcher keyed by route name, validation, identity resolution, DTO mapping and error bodies move out of `apps/server`, which keeps the Fastify glue; the domain to wire codecs move from `adapters-node` to `core-api` (entry `@fdash-app/core-api/wire`): 4, 4.1, 5.1, 14.
25. 2026-12-23: accessibility target WCAG 2.2 AA and the status line's 24 px targets on phones (decisions-log 2026-12-23): 11.7, 11.10.
26. 2026-12-24: a retry keeps the conflict policy the user chose (OQ-16): 5.4.
27. 2026-12-24: the core is written in Rust; the Node core left the repository (ADR-0021, ADR-0043): 1, 2, 3, 4, 5.3, 7, 9, 10, 13, 14, 15.
28. 2026-12-24: processes are linked over stdin and stdout; fdash's own server plugins are written in Rust and run as WebAssembly in wasmtime (ADR-0014, ADR-0042): 0, 3, 7.3, 8.2, 14.1.
29. 2026-12-25: viewers and plugin pages are tabs, a viewer's tab can move to a window of its own, the slot `sidePanel` is gone, and the viewer page kept ready is dropped after measuring it (ADR-0038): 8.1, 8.2, 8.6, 8.7, 11.4, 16, glossary.
30. 2026-12-25: the desktop app shows the machine's drives (ADR-0044), `/` clears the selection and Escape keeps it, the filter's keys act on the cursor, the right panel's tabs start at its edge (decisions-log 2026-12-24), and lines left from the Node core corrected: 1.2, 4, 5.1, 5.5, 6, 7, 9, 11.4, 11.6, 11.9, 12, 14, 15.
31. 2026-12-25: in the desktop app the main process and its windows are linked by Electron message ports (ADR-0014 amendment 2026-12-23): 7.1.
32. 2026-12-25: a plugin depends on the version of the plugin API, not on that of an SDK or of fdash, and its package ends in `.fdplug` (ADR-0020 amendment 2026-12-25): 2, 4, 8.2, 8.4, 8.5, 8.9, 15.2.
33. 2026-12-25: the parts of the plugin API that fdash never used are gone, among them the check of settings by a plugin and the page message `event` (decisions-log 2026-12-25, ADR-0023 amendment): 8.1, 8.7.
34. 2026-12-25: a viewer opens in the inactive panel, Tab and Shift+Tab switch panels in it too, Alt+F10 goes to the buttons, and the volume name of a drive is a description of its own (decisions-log 2026-12-25, ADR-0038, ADR-0044 amendment): 5.1, 8.7, 11.4, 11.10.
35. 2026-12-26: plugins may describe screens that fdash draws (ADR-0050), the text viewer shows files of any size and the core searches them (ADR-0051), a plan can edit an existing file (ADR-0049): 5.3, 7.5, 8.7, glossary.
36. 2026-12-26: the tab of a plugin can move to a window of its own, as that of a viewer (ADR-0038 amendment 2026-12-26): 8.7.
37. 2026-12-26: the instance configuration is `fdash.toml` instead of `fdash.yaml`, with the same keys and without a conversion (decisions-log 2026-12-26, ADR-0018 amendment): 5.1, 6.1, 9, 10.1, 10.3, 13, 14, 16.

Still pending: any row added to STATUS "To confirm afterwards" after C-118. See `docs/progress/STATUS.md` and `docs/progress/open-questions.md`.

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
- Core in Rust (one executable for server and job workers), web client and plugin pages in TypeScript (React + Vite), SQLite, one monorepo with pnpm and cargo.
- Every file operation that can take time runs as a **background job in its own OS process**, independent of the UI, isolated from failures and cancellable at any time.
- Extensible by **plugins** that can be installed and removed at runtime without rebuilding the app. Plugin code never runs inside the main server process and never mutates the filesystem directly.
- Clean (hexagonal) architecture with **enforced** dependency rules.
- **Priority is the web application.** The desktop application built with Electron is not part of v1, but the architecture and the plugin system must work unchanged in both deployments (section 14).

---

## 1. Product

### 1.1 What fdash is

A file manager for one person or household administering their own server or NAS, for example a media library on mounted volumes. It replaces SSH sessions and generic web file browsers with a fast, keyboard-friendly two-panel tool that also works well on a phone, and it can be extended with plugins that automate file organisation.

### 1.2 v1 user stories

1. Browse configured root folders (mounted Docker volumes; the desktop app also shows the machine's drives, ADR-0044) in two panels, each panel with tabs.
2. Work entirely with the keyboard (Total Commander style) or with the mouse.
3. Select files: single, toggle, range, all, by pattern.
4. Copy, move, rename, delete and create folders, with progress, cancellation and conflict resolution.
5. Close the browser while jobs run, come back later (from any device) and see their state.
6. On a phone: one panel, switch tabs by swiping anywhere on the list, create a new tab by swiping past the last tab, select by long-press, copy or move between tabs with a clipboard or by dragging the selection onto a tab.
7. View text and image files (F3) through built-in plugins.
8. Upload files from the device and download single files; download a folder or a selection as one archive packed by a plugin (ADR-0033).
9. Install, upgrade and remove plugins from the UI without rebuilding the application (the change takes effect after a controlled restart of the server); enable and disable plugins without a restart.
10. Access fdash through a reverse proxy protected by Authelia. fdash v1 has no authentication of its own and works with a single built-in user.

### 1.3 Non-goals for v1

- Dashboards, statistics or charts. fdash is a file manager, not a dashboard.
- Authentication, multiple users and per-user permissions. v1 has exactly one hard-coded user, but the architecture must support several identities later (section 12).
- Remote storage providers (SFTP, S3, SMB). The architecture must allow them later (section 5.1).
- Sync, versioning, office document editing, media streaming beyond simple preview.
- Trash, undo history. (Thumbnails left this list: renditions and placeholders from plugins, phase 1 before the 0.9 release, ADR-0034. Folder download as zip left it too: a job streaming a plugin's pack operation, ADR-0033.)
- An archive plugin (browse, copy out, pack, unpack). It comes after v1, but the core and the SDK must support it without core changes (sections 5.1, 5.3, 8.12). (A built-in zip plugin, `archive-zip`, was added in M5 at the owner's request, STATUS "Owner requests during M5" 2026-12-21; other formats such as tar and 7z stay after v1.)
- The desktop application itself (but see section 14: the design must allow it). (An Electron preview, `desktop-v0.1.0`, is released next to the server's `v0.9.0`; decisions-log 2026-12-21, section 14.)
- The movie organizer plugin (but see section 8.11: the SDK must be able to support it).

---

## 2. Architectural principles (hard constraints)

1. **Dependency rule.** Dependencies point inwards: apps → adapters → application → domain. Domain and application contain no framework, no I/O and no async runtime. In the web client the model (`web-core`) contains no React and no DOM.
2. **Ports and adapters.** Every interaction with the outside world (filesystem, database, processes, network, clock, randomness, browser APIs) goes through an interface (port) defined in an inner layer and implemented in an outer layer.
3. **Every long or risky operation is a job in its own OS process.** The server process never does bulk file I/O. A crash, hang or memory blow-up in one job must not affect the server, the UI or other jobs, and every job must be killable.
4. **Plan, then execute.** Every filesystem mutation is described first as a `Plan` (a list of `Operation`s), validated by the core, optionally previewed by the user, and only then executed by the core job runtime. Plugins produce plans; they never mutate files themselves.
5. **One writer to persistent state.** Only the server process opens SQLite and writes the JSON state files. Workers and plugin hosts report through IPC.
6. **Contracts are shared and validated.** Every wire format (HTTP, WebSocket, worker IPC, plugin RPC, plugin manifest, configuration) is a zod schema in `@fdash-app/contracts` and is validated on both sides. Storage formats (JSON state files, SQLite rows) belong to the adapters (`fdash-adapters`), not to `contracts` (owner decision, decisions-log 2026-12-19). The Rust types of the wire formats are generated from the zod schemas.
7. **Commands, not handlers in components.** User actions are commands with ids, resolved and executed by frontend application logic, never implemented inside React components.
8. **Layout is presentation, state is model.** Panels, tabs, selection and cursor live in a pure model. One panel or two panels is only a rendering decision.
9. **Plugins depend only on the plugin API.** It is the only guarantee fdash gives to plugins and has a version of its own (8.9); neither the version of an SDK nor that of fdash counts. An SDK helps to develop against one version of the API, and a plugin's code imports nothing else of fdash.
10. **Fail loudly at boundaries.** Invalid external input is rejected with a typed error at the boundary. Inside the core, expected failures are values (`Result`), not exceptions.
11. **Testable by construction.** Every use case must be testable with in-memory adapters, without processes, network or disk.

---

## 3. Technology stack

Use the latest stable version of each tool at the time of M0, pin exact versions through the lockfile and record them in ADR-0001.

| Area | Choice | Why |
|---|---|---|
| Language | Rust for the core and fdash's own server plugins, TypeScript `strict` for the web client, plugin pages, contracts and tooling | Small and fast processes; one language for everything a plugin author or the UI touches. |
| Runtime | None for the core. Node.js, current LTS, for JavaScript plugins (its permission model) and for the build | Mature ecosystem, permission model for plugin processes. |
| Monorepo | pnpm workspaces + Turborepo | Fast installs, task caching, simple setup. |
| Validation | zod in `contracts`; the core validates with tables generated from it | One schema gives runtime validation and static types for every boundary. |
| HTTP server | axum on hyper with an own contract-driven route layer (generated route table) | Routes and validation straight from the shared contract table, thin layer at the edge. |
| Dependency injection | Manual composition root (constructor or factory injection) | No decorators or framework coupling; wiring stays explicit. |
| Persistence | SQLite through `rusqlite` with its bundled SQLite (jobs, steps, logs, plugin key-value data) plus atomic JSON files (settings, tab sets, plugin state) and an in-memory plan store (section 10) | No extra service, transactions where they matter, readable files where they suffice. |
| Worker IPC | Own framing for JSON messages and binary streams over the child's stdin and stdout; every message is validated against the contracts | Process isolation with a typed protocol. |
| Plugin RPC | JSON-RPC 2.0 over the same link (own implementation); the plugin runtime interface is defined once in WIT in `@fdash-app/contracts`, and the TypeScript SDK types and the transport zod schemas are generated from it, committed and checked for staleness (OQ-6) | Proven model (VS Code extension host, language servers); one language-neutral definition for JavaScript and WebAssembly plugins. |
| Logging | Own JSON logger (JSON lines to stdout) | Structured logs; worker and plugin logs are forwarded and tagged. |
| Frontend | React + Vite | Largest ecosystem, well known to agents. Plugin UI does not depend on it (sandboxed iframes, section 8.7). |
| Server state | TanStack Query | Caching of listings and jobs; WebSocket events only invalidate queries. |
| Client state | Zustand, as a thin adapter around pure reducers from `@fdash-app/web-core` | Logic stays testable without React. |
| Long lists | TanStack Virtual | Smooth scrolling in folders with tens of thousands of entries. |
| UI components | shadcn/ui (Radix) + Tailwind CSS | Accessible, keyboard-friendly primitives; component code lives in the repo. |
| Drag and drop | dnd-kit (pointer and touch sensors) | Native HTML5 drag and drop does not work on touch devices. |
| i18n | i18next | All UI strings go through it; English is the only shipped locale in v1, so adding a language later needs no refactoring. |
| Tests | Vitest, fast-check, Testing Library, Playwright (Chromium only); cargo test and proptest for the core; a black-box conformance suite over HTTP and WebSocket | Unit, property, integration and end-to-end (desktop and Android emulation). |
| Lint and format | Biome (formatter and general lint rules) + ESLint with a small set of type-aware typescript-eslint rules; rustfmt and clippy for the core | Biome keeps formatting and most linting fast; ESLint keeps the checks that need the TypeScript compiler (`no-floating-promises`, `no-misused-promises`, `switch-exhaustiveness-check`). |
| Unused code | Knip | Unused files, exports and dependencies across the workspace. |
| Architecture checks | dependency-cruiser; cargo-deny and an architecture test of the crates for the core | Dependency rules enforced in CI, not only documented. |
| Bundling | cargo (core), `tsc -b` and one bundle (plugin host), Vite (web) | One compiler per language (ADR-0009). |
| Container | `node:<LTS>-slim` (Debian), multi-stage build | It stays the base, because Node runs the plugin hosts; the core is compiled in a stage of the build on the same Debian. A glibc-based image avoids musl surprises with any native dependency. |

Rejected alternatives (do not reopen without an ADR): NestJS (decorators couple the domain to the framework), Redis/BullMQ (extra service, cannot reliably stop a running job), `worker_threads` for jobs (a native crash or out-of-memory kills the whole process), NoSQL databases (we need transactions and simple queries; SQLite JSON columns cover flexible data), Alpine images (musl issues with native modules).

---

## 4. Repository layout and dependency rules (hard constraints)

```
fdash/
  apps/
    plugin-host/     Entry point of a plugin host process
    web/             React single-page app (UI layer and browser adapters), PWA
    desktop/         Electron desktop app: main process and preload; it starts the core as a child process
  packages/
    contracts/       zod schemas for every wire format (HTTP, WebSocket, worker IPC, plugin RPC, plugin manifest, config)
    plugin-sdk/      The SDK for plugin authors, made for one version of the plugin API, entry points `server` and `web`
    web-core/        Frontend model and logic without React: workspace, commands, keymap, target resolution, gestures config, CoreClient port
    ui-kit/          Presentational React components (props in, events out; no data fetching, no business logic)
    fdash-plugin-sdk/ The SDK for plugins written in Rust (a crate)
  rust/crates/       json, domain, contracts (generated types), application, core-api, os (all `unsafe` code), adapters, job-runtime, wasm-host (WebAssembly plugins), server (the executable)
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
| `contracts` | nothing (third party: zod) | any workspace package |
| `plugin-sdk` | `contracts` | web packages, apps |
| `web-core` | `contracts` | React, DOM globals (use ports), Node packages, `ui-kit`, apps |
| `ui-kit` | nothing internal (third party: React, Radix, Tailwind) | any workspace package |
| `apps/plugin-host` | `contracts` | `plugin-sdk`, web packages |
| `apps/web` | `web-core`, `ui-kit`, `contracts` | Node packages, `plugin-sdk` (plugin UI runs in sandboxed iframes and bundles the SDK itself, section 8.7) |
| `apps/desktop` | `contracts` | everything else in the workspace; it starts the core as a process |
| `plugins/*` | `plugin-sdk` only (in Rust: `fdash-plugin-sdk`) | everything else |

The crates of the core (`rust/crates/`, names with the prefix `fdash-`), equal to `RUST_CRATES` in `tooling/architecture/src/rust-workspace.ts`, which also lists the third-party crates each may use:

| Crate | May depend on (workspace) |
|---|---|
| `json` | nothing |
| `domain` | `json` |
| `contracts` | `json` |
| `application` | `domain`, `json` |
| `core-api` | `application`, `contracts`, `domain`, `json` |
| `os` | nothing |
| `adapters` | `application`, `contracts`, `core-api`, `domain`, `json`, `os` |
| `job-runtime` | `adapters`, `application`, `contracts`, `core-api`, `domain`, `json`, `os` |
| `wasm-host` | `application`, `contracts`, `json`, `os` |
| `server` | `adapters`, `application`, `contracts`, `core-api`, `domain`, `job-runtime`, `json`, `os`, `wasm-host` |

Additional rules:

- No deep imports across packages. Each package exposes its public API through `src/index.ts` (and `plugin-sdk` through its `server` and `web` entry points and `testing`, its test harness for plugin authors, C-119). `fdash-job-runtime` never uses `fdash_adapters::server`, the persistence adapters, so that only the server can write state.
- Optional features are modules (ADR-0031): `modules/<name>/` folders in `web-core`, `apps/web` and, for per-user data, `contracts`, reached by other code only through the module's `index.ts` and wired in by one line in each side's `modules/registry.ts` (section 11.1).
- Code on either side of a process link uses only the `MessageTransport` port (ADR-0014); direct IPC calls outside the transport adapters fail an architecture test.
- `contracts` knows nothing about the domain. Mapping between wire DTOs and domain types lives in `fdash-core-api` (OQ-3 A, owner 2026-12-22): its request handlers map API DTOs, and its `wire` codecs are shared by every boundary that crosses it (the core API, `fdash-job-runtime`, `fdash-adapters`).
- Request handling that is not specific to one transport lives in `fdash-core-api` (OQ-3 A, owner 2026-12-22): validation against the contracts, identity resolution, idempotency keys, use case calls, DTO mapping, response validation and the mapping of errors to the contracts' error bodies. A transport (HTTP in `fdash-server`, the link of the desktop app) keeps only its framing: headers, CSRF, status codes, streaming bodies, WebSocket frames.
- The runtime interfaces that plugins program against (plugin context, task context, actions) are defined as types in `contracts`. `plugin-sdk` re-exports them with helpers such as `definePlugin`; `apps/plugin-host` implements them, which is why it does not import `plugin-sdk`; the core has them as generated types.
- Inside `apps/web`, only files under `src/infrastructure/` may use `fetch`, `WebSocket`, `localStorage` or other browser I/O APIs.
- Enforce all of the above with dependency-cruiser and lint import restrictions (Biome `noRestrictedImports`). M0 must include a deliberately broken fixture proving that CI fails on a violation.

---

## 5. Domain model (`fdash-domain`)

### 5.1 Roots and paths

- **Root**: a named top-level location configured by the administrator, typically a mounted volume. The desktop app adds a root for each drive of the machine by itself (on Linux one for the whole tree) unless `desktop.drives = false`; a server never does (owner decision 2026-12-24, ADR-0044). `{ path: VfsPath, label, volumeName?, capabilities }`, where `path` is the root directory (a configured root or a mount), `volumeName` the name of a drive's volume, shown only as a description in lists of roots, and capabilities are `writable`, `caseSensitive`, `supportsSymlinks`, `supportsPosixPermissions`.
- **VfsPath** (structured, owner decision A1, ADR-0004): `{ rootId, mount?, segments[] }`.
  - `rootId` is always the id of a configured root or a drive, also for a path inside a mounted archive, so access rules per root (ADR-0016) cover archives too.
  - `mount` is present when the location is inside a file opened as a folder: `{ source: VfsPath, providerId }` (see mounted roots below).
  - `segments` are `EntryName`s relative to the root or mount directory.
  - Instances are immutable and created only through factories (`VfsPath.root`, `fromSegments`, `mountRoot`, `parse`, `parseText`); helpers `rootPath`, `rootKey`, `mountDepth`, `pathText`, `mountChain`, `pathLineage` live in the domain.
  - Wire and storage use the structured form (contracts `VfsPathSchema`; a segment on the wire is a string, or `{ bytes: base64 }` for a name that is not valid UTF-8). Mapping happens at the boundaries (`wire/path_dto.rs` in `fdash-core-api`, the core API's mappers; OQ-3 A).
  - **Text form for display and URLs only**, Unix-like with the root id as the first segment (owner decision 2026-12-20): `/media/Movies/Alien (1979)`, the root itself `/media`, inside a mount `/media/a.zip//acme-zip.zip:/dir/file`, nested `/media/a.zip//acme-zip.zip:/b.tar//acme-tar.tar:/x`. The roots overview is `/` where a text is needed (path bar, editing); it is not a path. Root ids cannot contain `/`, `%` or `:` (`^[a-z0-9][a-z0-9_-]{0,31}$`), so the first segment is unambiguous, and a root has no trailing `/`. In names, `%`, `/`, `:`, control characters and escaped bytes are percent-encoded (`encodeSegment`, `decodeSegment`), so the text is unambiguous for every name, including names with a colon or a slash. Only the canonical escape is accepted (an escape that spells valid UTF-8 must be written literally), so each path has exactly one text. HTTP query parameters use the text form (`VfsPathTextSchema`); request and response bodies use the structured form.
  - `rootKey(path)` identifies the tree a path lives in (the configured root id, or a canonical text for a mount). It is the key of maps (providers, capabilities, mount lifetimes); it is never parsed.
- **EntryName** (A1): one segment. Names whose bytes are valid UTF-8 are Unicode strings, never normalised and compared exactly (case folding only by root capability, `pathKey`). Bytes that are not valid UTF-8 (possible on Linux) are kept reversibly as lone surrogates U+DC80 to U+DCFF ("surrogate escape", `entryNameFromBytes`, `entryNameToBytes`); valid UTF-8 never decodes to a lone surrogate, so every file can be listed, opened, copied and renamed. Validation is generic: empty, `.`, `..`, NUL and other lone surrogates are rejected; `/`, `\` and `:` are allowed in the domain because paths are structured. A provider rejects names its platform cannot store (`/` on POSIX, reserved names on Windows) with `INVALID_NAME`. `displayName` renders escaped bytes as `\xNN` for messages. Property tests (proptest) cover byte round trips, text round trips and canonical escapes.
- **Mounted root** (temporary mount, owner decision A2): a file opened as a folder by a VFS provider contributed by a plugin, for example an archive. The mount is identified only by its source file and its provider (`<pluginId>.<providerId>`), so the same archive always gives the same path and a tab showing it recreates the mount after a restart. Mounts nest (an archive inside an archive: the source lies in another mount), up to 8 levels (`MAX_MOUNT_DEPTH`). A mounted root is read-only in v1, its label is the source file's name, and its capabilities come from the provider. The path bar builds its breadcrumb from the chain of sources (`media / a.zip / dir`).
- **Mount lifetime** (application, pure state model keyed by `rootKey`): a mount stays open while a client shows it in a tab, a job reads from it, or a mount nested in it is open (including while a nested mount is being opened); without holders it closes after a grace period. Mounts live in memory only (section 10.4).
- **The domain never sees OS paths.** Only VFS adapters translate a `VfsPath` into an OS path. This keeps the door open for Windows (desktop app) and remote providers.
- Platform-specific restrictions (Windows reserved names, trailing dots, case-insensitive collisions) are provider capabilities checked by the adapter, not hard-coded in the domain.

### 5.2 Entries

`Entry { path: VfsPath, name, displayName, kind: "file" | "directory" | "symlink" | "other", size?, mtime, mode?, isHidden, symlinkTarget?, childCount? }`.
`childCount` is the number of direct children of a directory, present only when the provider counted it.
Hidden means "name starts with a dot" in v1. `displayName` is the readable rendering of `name` (escaped bytes as `\xNN`); the structured `name` is what commands use.

A listing is an envelope `DirectoryListing { entries, complete, cursor? }` (owner decision C5). v1 returns everything with `complete: true`; clients already request the next page with `cursor` while `complete` is false, so paginated listings of huge folders need no contract change.

### 5.3 Operations and plans

```ts
type Operation =
  | { type: "mkdir"; path: VfsPath }
  | { type: "copy"; from: VfsPath; to: VfsPath }        // file or directory (recursive)
  | { type: "move"; from: VfsPath; to: VfsPath }
  | { type: "rename"; path: VfsPath; newName: EntryName } // same directory
  | { type: "delete"; path: VfsPath }                     // recursive for directories, permanent in v1
  | { type: "writeFile"; path: VfsPath; content: Uint8Array } // small files only (default limit 1 MiB), e.g. .nfo from plugins
  | { type: "editFile"; path: VfsPath; expected: ExpectedFile; pieces: EditPiece[]; changes: EditChange[]; keepTime: boolean } // an existing file, described as a whole (ADR-0049)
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

Partial files are `.fdash-partial-<jobId>-<seq>` for core copies and `.fdash-partial-<jobId>-<seq>-<part>` for plugin operation outputs; `isPartialLocationAllowed` (domain) decides where a step may place them (next to its target, below a declared output).

Domain services:

- `PlanBuilder`: builds plans for core user actions (copy or move sources to a target directory, create folder, rename, delete).
- `PlanValidator`: pure checks that need no I/O, keyed by `rootKey`: no operation copies or moves a directory into itself (also through a mount lineage: a copy, move or file output may not land inside the archive it reads), no two operations write the same target, names are valid, `writeFile` content within limits, no target is read-only according to root capabilities passed in. An `editFile` keeps old bytes only in order and without overlap, drops only bytes that lie in its checked parts, stays within the limits for new bytes, and is the only operation of the plan that writes the file up to then. Returns typed errors.
- Checks that need I/O (existence, free space) are done by use cases through ports, and again by the worker immediately before each step.
- Paths in mounted roots depend on their source file: an operation that removes the archive or one of its ancestors makes later reads from it invalid, and reading from an archive that an earlier operation of the same plan writes is rejected. Writes into a mounted root fail with `ROOT_READ_ONLY` (v1).

**Plugin operations.** `pluginOperation` extends the rule "plugins do not write" in one controlled way: the plugin may write only to its `declaredOutputs`. They are validated like every other target (roots exist and are writable, no two operations write the same path, no output inside one of the operation's own inputs), shown in the plan preview, and checked for conflicts with the plan's policy. Whether an output is a file or a directory is declared by the operation in the manifest (`output: "file" | "directory"`, required) and looked up by the validator (`pluginOutputKind(pluginId, operationId)`); an operation the validator cannot resolve is rejected. A file output is written exactly (pack) and must be neither an input nor a root. A directory output is a merge scope (the core creates it when missing; the plugin creates items below it; unpacking into the current folder or a root is allowed); its writes are confined to it (`Confinement.confineTo`: no symlink between the scope and the written item, checked when created and again at the final rename), because the names come from untrusted archive content. The plugin never opens files itself: it reads its `inputs` (and items below them) through the SDK and writes each output through a stream the core gives it, into a partial file (`.fdash-partial-<jobId>-<seq>-<part>`) that the core renames atomically when the operation succeeds and deletes after a cancel or crash. When one output is complete it is renamed into place from the partial file announced with `stepStarted`, so a later kill leaves the finished output alone (STATUS C-70, OQ-15 A); directories a failed step created below a directory output are removed again when empty. The plugin code runs in a plugin sandbox process started by the job worker (7.1, ADR-0013), with progress, heartbeat and cancellation like any other step.

### 5.4 Jobs

```ts
type JobKind = "plan" | "pluginTask" | "upload" | "download"; // upload: owner decision 2026-12-21, ADR-0029; download: ADR-0033

type JobStatus =
  | "draft"          // waiting for Start, no target yet: a clipboard copy/cut (section 11.5) or a plugin's plan template (ADR-0027)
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
| draft | queued (a paste or Start turns the draft itself into the queued job, with its id, for every kind: copy, cut, plan template; owner decision 2026-12-21). A draft that is cleared or expires is deleted, not cancelled: it is no job the user ran and would only fill the history (`DiscardJob`, `expireDrafts`, `DELETE /jobs/:id`; C-51) |
| queued | running, cancelled |
| running | waitingInput, cancelling, succeeded, failed, interrupted |
| waitingInput | running, cancelling, interrupted |
| cancelling | cancelled, failed, interrupted |
| interrupted | queued (resume), cancelled (discard) |

A `Job` records `{ id, kind, status, ownerId, label, plan?, draft?, task?, progress, error?, createdAt, startedAt?, finishedAt?, attempt, notResumable?, retriedAs? }`. **Retry** (owner decision, decisions-log 2026-12-21): `failed` stays terminal; Retry runs a failed plan job's plan again as a new job and marks the failed job `retriedAs` (it stays in the history with its error); what the failed job finished is found again by its recorded steps and not done again, and the new job keeps the conflict policy the user chose (owner decision 2026-12-24, OQ-16): an item that was begun and cannot be proven to be done gets a numbered name or is asked about, it is never lost. A failed plugin task has no Retry (its command is run again). A plugin task job stores the `pluginVersion` it ran with: after a restart a task whose plugin was removed fails, and one whose plugin version changed restarts from the start (OQ-5). `notResumable { reason }` marks an interrupted job that cannot be resumed (its stored plan or task is in a format this build cannot read, or the plugin version it needs is gone; D1, ADR-0018); the state machine then refuses `interrupted → queued` and the user can only discard it. A draft job has `kind: "plan"` and no plan. Its `draft` is a clipboard draft `{ kind: "transfer", mode: "copy" | "cut", sources }`, or a plan template a plugin's command created (`{ kind: "planTemplate", title, pluginId, pluginVersion, operations, conflictPolicy }`, its operations' outputs named below the folder chosen at Start; owner decision 2026-12-21, ADR-0027); pasting or starting builds the plan from the draft and the chosen target. `progress` is `{ phase: "scanning" | "working", bytesDone, bytesTotal?, itemsDone, itemsTotal?, currentItem? }`. **Job labels** (owner decision 2026-12-21): `label` describes what the job does as data, never as a finished sentence: `{ kind: "copy" | "move", items, target? }` (no target while a clipboard draft waits; a cut is a move), `{ kind: "delete", items }`, `{ kind: "rename", items, newName }`, `{ kind: "newFolder", items, target }`, `{ kind: "upload", items, target }` (owner decision 2026-12-21, ADR-0029), `{ kind: "download", items, fileName }` (ADR-0033), `{ kind: "plugin", pluginId, commandId?, title, items? }` (the plugin's own title for its plan, task or waiting job, else its command's manifest title with the selection) and `{ kind: "text", text }` for jobs stored before labels were structured; `items` holds the first two names and the count. Clients render it in their language in two forms: a short one for chips ("Copy · a.txt", "Copy · a.txt, b.txt", "Copy · 12 items", "Move · Movies", "Delete · 3 items", "Unpack backup.zip") and a long one for accessible names, details lines and status messages (`Copy "a.txt" to /work/dst`).

A **JobStep** is one concrete unit of work (one file copied, one directory created). Steps are recorded as they complete (in batches) so that an interrupted job can resume and the user can see what happened. Steps are not all pre-expanded up front, because a tree can contain millions of files.

### 5.5 Errors and results

- Expected failures are returned as `Result<T, DomainError>`. The core uses Rust's `Result`.
- `DomainError` is a discriminated union with a `code`: `NOT_FOUND`, `ALREADY_EXISTS`, `PERMISSION_DENIED`, `OUTSIDE_ROOT`, `NOT_A_DIRECTORY`, `ROOT_READ_ONLY`, `INVALID_NAME`, `CYCLE`, `NO_SPACE`, `IO_ERROR`, `CANCELLED`, `CONFLICT`, `INVALID_TRANSITION`, `PLUGIN_ERROR`, `VALIDATION_ERROR`, `UNSUPPORTED`, `WORKER_CRASHED`, `WORKER_UNRESPONSIVE`, `PROTOCOL_ERROR`, `PLAN_EXPIRED`, `UPLOAD_INTERRUPTED` (an upload job whose browser stopped sending, that stalled, or that a server restart ended; owner decision 2026-12-21, ADR-0029), `DOWNLOAD_INTERRUPTED` (a download job the browser never fetched or that a server restart ended; ADR-0033).
- Exceptions are only for programmer errors. The transport maps error codes to HTTP status codes in one place.

---

## 6. Application layer (`fdash-application`)

### 6.1 Ports

Ports are Rust traits in `rust/crates/application/src/ports/`. The signatures below are written in TypeScript and show the meaning; keep them minimal and stable.

```ts
type ByteSource = AsyncIterable<Uint8Array>;

interface VfsProvider {
  readonly root: VfsPath;                           // root directory served: a configured root or a mount
  capabilities(): RootCapabilities;
  list(dir: VfsPath, opts?: { signal?; cursor?; limit? }): Promise<Result<DirectoryListing, DomainError>>; // C5 envelope
  stat(path: VfsPath): Promise<Result<Entry, DomainError>>;
  read(path: VfsPath, range?: { start: number; end?: number }): Promise<Result<ByteSource, DomainError>>;
  freeSpace(): Promise<Result<number | undefined, DomainError>>;
  // Mutation primitives. Used by the job runtime and by uploads only.
  // Confinement { confineTo?: VfsPath }: no symlink between confineTo and the mutated item (plugin outputs).
  mkdir(path: VfsPath, opts?: Confinement): Promise<Result<void, DomainError>>;
  write(path: VfsPath, data: ByteSource, opts: { overwrite: boolean; mtimeMs?; mode?; signal? } & Confinement): Promise<Result<void, DomainError>>;
  rename(from: VfsPath, to: VfsPath, opts: { overwrite: boolean } & Confinement): Promise<Result<void, DomainError>>;
  remove(path: VfsPath, opts: { recursive: boolean }): Promise<Result<void, DomainError>>;
}

interface RootRegistry { list(): Root[]; provider(id: RootId): Result<VfsProvider, DomainError>; sameDevice(a, b); renameAcrossRoots(from, to, opts & Confinement); } // configured roots and, in the desktop app, drives
interface PluginVfsProviderFactory { open({ root: VfsPath, spec: MountSpec, source: VfsProvider }): Promise<Result<VfsProvider, DomainError>>; } // provider code runs in the plugin host, reads the source through `source` (ranges); read-only VfsProvider
interface AccessPolicy { check(identity, action: "read" | "write" | "control" | "manage", resource): Promise<Result<void, DomainError>>; } // A3, ADR-0016; v1: AllowAllAccessPolicy
interface MessageTransport { send(json); onMessage; onConnect; onDisconnect; openStream(): OutgoingBinaryStream; onStream(listener); close(); } // C1, ADR-0014: JSON messages plus raw binary streams
interface JobRepository { /* save, get, list, saveSteps, markInterrupted, prune */ }
interface JobScheduler { submit(job: Job): Promise<void>; cancel(id: JobId): Promise<void>; answer(id: JobId, a: Answer): Promise<void>; }
interface EventPublisher { publish(e: CoreEvent): void; }
interface PluginRegistry { /* installed plugins, manifests, enabled state */ vfsProviders(); operations(); } // declarations of enabled plugins
interface PluginGateway { invokeCommand(...): Promise<Result<PluginAction, DomainError>>; computeColumn(...): Promise<...>; } // implemented by the application's plugin coordinator
interface PluginHostPool { onEvent(listener); activate(pluginId): Promise<Result<void, DomainError>>; call(request): Promise<Result<unknown, DomainError>>; release(pluginId): Promise<void>; stopAll(): Promise<void>; } // process mechanics only, thinks in plugins (ADR-0011)
interface PluginPackageManager { stageInstall(pkg); stageRemove(id); cancelPending(id); listPending(); applyPending(); } // results say "afterRestart" or "now" (8.4)
interface ApplicationLifecycle { restart(): Promise<void>; startId: string; } // Node: exit code 75; desktop shell: its own way
interface InstanceConfig { /* read-only values from fdash.toml */ }
interface UserSettingsRepository { get(userId): Revisioned<UserSettings>; update(userId, patch, baseRevision): Result<Revisioned<UserSettings>, DomainError>; } // CONFLICT on a stale revision (D2, ADR-0019)
interface UserDataStore { /* per-user data that feature modules declare (documents and collections, values opaque JSON, with revisions) */ } // ADR-0032; replaces TabSetRepository (tab sets are the collection of the tab sets module)
interface PluginStateRepository { /* enabled, crash count, disabled reason, installed version */ }
interface PluginSettingsRepository { get(pluginId); update(pluginId, patch); }
interface PluginKvStore { get(pluginId, scope, ownerId, key); set(...); delete(...); list(...); } // scope "global" | "user" (D3, ADR-0020; the M0 port still has (pluginId, key), extended in M5)
interface PlanStore { put(plan, ownerId); get(id, ownerId); delete(id, ownerId); sweep(now); } // in memory, TTL and caps from InstanceConfig
interface IdentityProvider { identify(req: RequestMeta): Result<UserIdentity, DomainError>; } // v1: SingleUserIdentityProvider, always { id: "owner", displayName: "Owner" }
interface Clock { now(): Date; }
interface IdGenerator { next(): string; } // time-sortable ids (UUIDv7)
interface Logger { debug/info/warn/error(msg, fields?) }
interface WorkerPool { start(job, spec): WorkerHandle; } // spawns, messages and kills job workers and reports their events; no scheduling policy
interface ProcessLauncher { spawn(spec): ManagedProcess; } // ManagedProcess = MessageTransport + pid, onExit, kill; hides POSIX vs Windows process groups
interface Platform { openWithSystem?(p: VfsPath); revealInOs?(p: VfsPath); } // native integrations, unsupported on web
```

`RootResolver` (application service, not a port) is the only way use cases and the job coordinator reach a root: configured roots through `RootRegistry`, mounted roots opened on demand through `PluginVfsProviderFactory` (nested mounts open their parents first, holding them while the nested one opens) and kept alive by the mount lifetime model (5.1). Because a path inside a mount names its source and provider, any path resolves without prior registration.

`IdempotencyCache` (application) remembers outcomes of mutating requests by client key (B3, ADR-0017).

### 6.2 Use cases

Each use case is a function or small class that receives its dependencies explicitly and returns a `Result`. No framework types appear in signatures. Every use case checks `AccessPolicy` before touching files, jobs, plugins or settings (listing use cases filter instead of failing). Use cases are created through one catalogue (`UseCases`), and a test runs each of them under a deny-all policy (A3, ADR-0016).

- Read: `ListRoots`, `GetRoot`, `ListDirectory`, `StatEntry`, `ReadFileContent` (preview, download, range requests). All of them work in mounted roots too.
- Mounts: `ListMountProviders` (detection by extension and signature), `OpenMount`, `ReportClientMounts` (the set of mounted roots a client's tabs show), `SweepMounts` (closes idle mounts).
- Write: `UploadFile` (streams to a temporary name, then renames). An upload is a job (owner decision 2026-12-21, ADR-0029): `CreateUploadJob` checks the files, answers existing names when the policy is `ask` (the browser asks before the job starts), creates the new folders and starts one `upload` job per user action; `SendUploadFile` streams each file through `UploadFile` into that job. The `JobCoordinator` runs upload jobs without a worker (port `UploadScheduler`): progress in bytes and files, cancel from any device aborts the stream and removes the temporary file, a server restart fails the job (`UPLOAD_INTERRUPTED`, not resumable).
- Plans and jobs: `BuildTransferPlan` (copy or move), `BuildCreateFolderPlan`, `BuildRenamePlan`, `BuildDeletePlan`, `SubmitPlan`, `CreateClipboardDraft`, `AddToClipboardDraft`, `PasteClipboardDraft`, `StartDraft` (any job waiting for Start, ADR-0027), `CancelJob`, `AnswerJobQuestion`, `ResumeJob`, `RetryJob` (decisions-log 2026-12-21), `DiscardJob`, `ListJobs`, `GetJob`.
- Downloads (ADR-0033): `CreateDownloadJob` (read access to every source, sources in one folder, an enabled plugin declaring the download role), `OpenDownload` (claims the job once and streams it).
- Plugins: `InstallPlugin`, `UninstallPlugin`, `EnablePlugin`, `DisablePlugin`, `InvokePluginCommand`, `StartPluginTask`, `ComputePluginColumn`.
- Plans: `GetPlan`, `DiscardPlan` (plans themselves are built by the plan use cases above).
- Settings and identity: `GetUserSettings`, `UpdateUserSettings`, `GetPluginSettings`, `UpdatePluginSettings`, `GetCurrentUser`.
- Per-user data of feature modules (ADR-0032, replacing `ListTabSets`, `SaveTabSet` and `DeleteTabSet`): `GetUserData`, `SaveUserDocument`, `SaveUserDataItem`, `DeleteUserDataItem`.

---

## 7. Process topology and background jobs

```
Browser (UI) ── HTTP + WebSocket ──► [server process]
                                       ├─ HTTP transport (thin)
                                       ├─ use cases
                                       ├─ JobCoordinator  (application; implements JobScheduler)
                                       ├─ WorkerPool      (adapter; processes and IPC)
                                       ├─ PluginManager   (implements PluginGateway)
                                       └─ SQLite + JSON state files (single writer), PlanStore (memory)
                                            │ process + link            │ process + JSON-RPC
                                            ▼                           ▼
                                   [worker process] × N        [plugin host process] × M
                                   one per running job          one per active plugin
```

### 7.1 Rules

1. The server process only lists, stats, streams downloads and uploads, and runs small metadata operations needed by use cases. All copy, move, delete, mkdir, rename and writeFile operations run in workers.
2. Exactly one worker process per running job. The worker receives the job over IPC, executes it, reports and exits. Scheduling policy (queue, lanes, limits, state transitions, persistence, events) lives in `JobCoordinator` in `application`. The `WorkerPool` adapter starts its own executable as a worker (`--fdash-job=<id>`) through `ProcessLauncher` and only spawns, messages and kills workers. Both are one executable; a crate rule keeps the server's code apart. In this document "supervisor" means these two together (ADR-0007).
3. Workers never open the database. Everything they want to persist goes to the supervisor as IPC messages.
4. A worker aborts its current step and exits when its link to the supervisor disconnects (`MessageTransport.onDisconnect`; its link closes), so no orphan keeps working after a server crash.
5. A plan that reads from a mounted root or contains a `pluginOperation` step needs plugin code. The worker never loads it itself: it starts a **plugin sandbox process** (ADR-0013) with read access to the plugin's directory only, no write access, no network and no OS paths of user data (Node permission model, section 8.8). The worker serves the sandbox the source and input bytes and accepts its output streams, all through the core's VFS providers and `MessageTransport` binary streams. The sandbox is in the worker's process group, so killing the job kills it. Selection, progress, conflicts and cancellation work as for every other job.
6. Workers run in their own process group so the supervisor can kill the whole group. On POSIX it is a process group of its own, on Windows a job object, both behind `ProcessLauncher`.
7. Every process link (server and worker, server and plugin host, worker and sandbox) goes through the `MessageTransport` port (ADR-0014): JSON messages only, plus raw binary streams for content. Binary data over about 1 MiB never travels in a JSON message. On-disk copies and moves are done by the worker directly through its VFS providers; downloads and uploads are streamed by the server over HTTP. An architecture test forbids direct use of `process.send` and similar outside the transport adapters; in the core, clippy allows starting processes only in `fdash-os`. Exception (ADR-0014 amendment 2026-12-23): in the desktop app the main process and its windows use Electron message ports behind `ChannelPort`, with the same rules.

### 7.2 Scheduling

- Global limit of concurrently running jobs (default 4) and a per-root limit (default 2), both configurable.
- A separate fast lane (default 2 slots) for small plans (single rename, mkdir, small delete) so they never wait behind a 50 GB copy.
- FIFO within each lane.

### 7.3 Worker IPC protocol (`contracts/ipc`)

Messages travel over `MessageTransport` (ADR-0014). The parent writes to the child's stdin and reads its stdout; stderr is the log. Messages (JSON, at most 64 MiB) and binary streams (pieces of at most 256 KiB) share the two pipes in frames with a 12-byte header, defined once in `contracts/src/ipc/link-frames.ts`. A stream nobody reads stops after 2 MiB and holds up nothing else. Anything else a child writes into the link ends that child.

Supervisor to worker: `start { job }` (with the roots, and the plugin code the plan needs, `plugins: []` otherwise), `cancel { reason }`, `answer { questionId, answer, applyToAll }`.
Worker to supervisor: `ready`, `heartbeat { ts }`, `progress { ... }` (at most 4 per second), `stepStarted { stepRef, partial? }` (also announces each plugin operation output's partial file, STATUS C-70; the former `partialFile` and `outputDone` messages were removed, OQ-15 A, worker protocol 8), `stepsDone { steps[] }` (batched), `question { questionId, kind: "conflict", details }`, `log { level, message, fields }`, `result { status, summary, error? }`. Partial files are VfsPaths the supervisor checks with `isPartialLocationAllowed` before it ever deletes one.
Both sides validate every message against the contracts. An invalid message is a protocol error: the supervisor kills the worker and fails the job.

### 7.4 Cancellation, hangs and crashes

- **Cancel**: status becomes `cancelling` and the supervisor sends `cancel`. The worker sets its cancel signal; copy loops check the signal at every chunk (for example every 1 MiB), delete the current temporary file and report `result: cancelled`.
- **Escalation**: if no result arrives within the grace period (default 5 s), the supervisor sends SIGTERM to the process group, then SIGKILL after another 3 s, and deletes the temporary file announced in the last `stepStarted`.
- **Heartbeat**: every 2 s. No heartbeat for 15 s means the worker is hung: kill it and fail the job with `WORKER_UNRESPONSIVE`.
- **Crash**: an exit without a `result` fails the job with `WORKER_CRASHED` and the exit code or signal. Other jobs and the server keep running.
- **Server restart**: on startup, jobs in `running`, `cancelling` or `waitingInput` become `interrupted`. The supervisor kills leftover worker processes if their PID still belongs to an fdash worker (verify through `/proc/<pid>/cmdline` on Linux; skip otherwise), and a `cleanup` worker removes `.fdash-partial-*` files of those jobs in the background after startup, so the server does no tree walk and starts listening at once; a job resumed meanwhile waits for it (STATUS C-44, accepted under owner delegation 2026-12-20). Resuming skips completed steps and redoes the incomplete one from scratch.

### 7.5 File operation semantics

- **Copy file**: write to `<targetDir>/.fdash-partial-<jobId>-<seq>`, then rename to the final name (atomic on the same filesystem). Preserve mtime; preserve mode where the provider supports it.
- **Copy directory**: walk depth first, create directories, copy files. Symlinks are copied as symlinks only if the provider supports them and the link target stays inside a root; otherwise they are skipped with a warning. Never follow a symlink that points outside a root.
- **Move**: same device means a single rename. Across devices it is copy, verify (size; optional checksum setting), then delete the source, file by file, so that a cancelled or crashed move never leaves a file missing from both places.
- **Edit file**: the worker compares the file with what the plan expects (size, time, digests of the parts the plugin read) right before it writes. It writes the new version to a partial file beside it with the mode, owner, access list, extended attributes, alternate streams and creation time of the old one, syncs it, reads it back and renames it over the old file. A file that changed, is held, read-only or gone stays as it is with a warning, and the job goes on. A file with several hard links is left out unless the user chose it. `writeFile` over an existing file keeps the same attributes.
- **Delete**: recursive and permanent in v1, always with UI confirmation, executed as a job.
- **Copy out of a mounted root** (F5 in an archive): an ordinary copy job whose source provider is the plugin's provider, run inside the worker (7.1). Contents are streamed; no temporary extraction.
- **Plugin operation outputs**: each output file is written to its own partial file and renamed into place when it is complete (its partial file announced with `stepStarted`, STATUS C-70, OQ-15 A); conflicts use the plan's `ConflictPolicy`, decided by the core before a stream is handed to the plugin. Writes below a directory output are confined to it (no symlinks on the way, checked at creation and at the rename). A cancelled or crashed operation leaves no partial file and no half-written output; outputs already reported done stay, and directories the step created are removed again when empty.
- **Conflicts**: the plan's `ConflictPolicy` applies. With `ask`, the worker sends a `question`, the job becomes `waitingInput`, the UI asks the user, and the answer can apply to all remaining conflicts. `rename` produces `name (2).ext`, `name (3).ext`, and so on.
- **Scanning phase**: before working, the worker computes totals (bytes, items) in a cancellable scan phase so progress is meaningful. Progress is indeterminate until the scan finishes.
- **Free space**: for cross-device copies, check free space after scanning when the provider supports it and fail early with `NO_SPACE`.
- **Re-validation**: immediately before every step the worker re-checks that source and target resolve inside their roots (protects against symlinks swapped in during the job).

---

## 8. Plugin system

### 8.1 Execution contexts

| Context | Where it runs | Used for | Limits |
|---|---|---|---|
| Manifest | read by the server, no code | Static contributions: commands (with recommended keys), columns, settings schema, VFS providers, operations (with an optional download role, ADR-0033), file types with icons (OQ-7), the rendition role (ADR-0034), viewer pages and pages in tabs, activation events | Validated against the contracts |
| Plugin host | own process per plugin, started lazily | Short calls: command handlers that return an action, column values; browsing mounted archives (VFS provider list, stat, read) | Per-call timeout (default 5 s); restart with backoff; reads a mount's source only through the core |
| Plugin task | plugin sandbox process started by the job worker, in its process group (`pluginTask` job, ADR-0024, which supersedes ADR-0010) | Long work: scanning, network lookups, analysis | Normal job controls (cancel, heartbeat, kill); read-only VFS: the worker serves the job owner's readable roots when the manifest asks for `fs: "read"`, plugin code never sees an OS path; network only through the worker's `http.fetch` within `permissions.network`; `kv` and settings through the server; output is a plan and/or a report |
| Provider and operation code in a plan job | plugin sandbox process started by the job worker (`plan` job, ADR-0013) | Copying out of a mounted archive; `pluginOperation` steps (pack, unpack) | Normal job controls; read access to its own plugin directory only; reads the source or the step's inputs as streams served by the worker; writes only declared outputs through core streams |
| Rendition code (ADR-0034) | plugin sandbox process, on demand for the rows and viewers that need it; not a job in the jobs UI | Smaller raster versions of a file (thumbnails) and their ThumbHash placeholders | Limits on memory, time, concurrency and input size (megapixels); requests for rows that scrolled away are cancelled; reads the file through its granted read access |
| Web page (optional) | sandboxed iframe in the browser | Custom viewers (F3) and pages in tabs as plain HTML and JavaScript | `sandbox="allow-scripts"`; talks to fdash only through `postMessage` via the SDK (8.7); reads a file through a short-lived capability URL |

**Key rule:** plugins never mutate the filesystem directly. Mutations are always plans returned to the core, validated, previewed when `requiresConfirmation` is true (always true for plugin plans), and executed by the core job runtime. The only place plugin code produces file content is a `pluginOperation` step, and there it writes only to the plan's declared outputs through streams the core opens and finalises (5.3).

### 8.2 Package format

```
<plugin-id>/
  manifest.json
  server.js     (optional) ESM bundle; default export created with definePlugin()
  ui/           (optional) plain HTML pages with their JavaScript and CSS for viewers and pages in tabs
  assets/       (optional)
  README.md
```

Distributed as a folder or as a zip archive with the extension `.fdplug`, uploaded in the UI. Plugins are built separately from fdash against one version of the plugin API, usually with a published `@fdash-app/plugin-sdk`.

Server code comes in two formats behind one interface (OQ-6), and the manifest names the runtime: WebAssembly components, run by wasmtime in a process of fdash's own executable, and JavaScript, run by Node in a process with its permission model. fdash's own server plugins (`checksum`, `renditions`, `archive-zip`) are written in Rust and run as WebAssembly; plugins of others may be either. JavaScript is never compiled to WebAssembly. Pages stay HTML and JavaScript.

Example manifest:

```json
{
  "id": "movie-organizer",
  "name": "Movie Organizer",
  "version": "1.0.0",
  "api": "^0.6.0",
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
    "operations": [{ "id": "pack", "title": "Pack", "output": "file", "form": { "type": "object", "properties": { "level": { "type": "number" } } } }, { "id": "unpack", "title": "Unpack", "output": "directory" }],
    "commands": [
      { "id": "acme-zip.pack", "title": "Pack into zip", "placements": ["contextMenu", "palette"], "keys": ["Alt+F5"] },
      { "id": "acme-zip.unpack", "title": "Unpack", "placements": ["contextMenu"], "keys": ["Alt+F9"], "when": "fileExtensions == '.zip'" }
    ],
    "viewers": [{ "id": "acme-zip.info", "title": "Archive info", "page": "ui/info.html", "extensions": [".zip"], "mobile": true }]
  }
}
```

The manifest schema lives in `contracts/src/plugins/manifest.ts`. Unknown fields are rejected unless prefixed with `x-` (`parsePluginManifest` drops them before strict validation; the JSON Schema states the same rule with `patternProperties`). Key chords use the canonical notation: modifiers in the order Ctrl, Alt, Shift, Meta, each at most once, then the key (`Ctrl+Alt+F5`), so equal chords are equal strings.

### 8.3 Locations, built-in and installed plugins

- Built-in plugins: `<app>/plugins/<id>/`, part of the Docker image, built from `plugins/` in this repository. They cannot be uninstalled but can be disabled.
- Installed plugins: `/config/plugins/<id>/<version>/`.
- Plugin state: `/config/plugins/state.json`. Plugin settings: `/config/plugin-data/<id>/settings.json`. Plugin key-value data: the `plugin_kv` table in SQLite (section 10).
- Built-in plugins use exactly the same format and SDK as external ones. They prove that the SDK is sufficient.

### 8.4 Lifecycle

Installing, upgrading and removing a plugin take effect only after a controlled restart of the application. Nothing is installed, swapped or unregistered while the server runs. Enabling and disabling take effect immediately. Plugins are still added and removed without rebuilding the application and still run in their own processes.

- **Install (staging)**: upload, unpack to a temporary folder, validate the manifest, check the range of API versions (for a WebAssembly component also the version it was built for), reject ids that collide with built-in plugins, show requested permissions, ask the user to confirm, then move the package into a pending area (`/config/plugins/.pending/`). The plugin is listed with the pending change "install"; it becomes active at the next start. Emit `plugins.changed`.
- **Upgrade (staging)**: the same steps for a new version of an installed plugin; the old version keeps running until the restart. Pending change "upgrade to <version>".
- **Remove (staging)**: marks the plugin for removal; it keeps working until the restart. Pending change "remove". Plugin data is kept unless the user chooses to delete it.
- **Cancel a pending change**: discards the staged package or the removal mark.
- **Apply at startup**: before plugins are loaded, the server applies pending changes in order (remove, upgrade, install): move or delete files, update `/config/plugins/state.json`. A change that fails is reported in the plugin list with its error and does not stop the server. An interrupted plugin task whose plugin was removed by the restart fails ("plugin removed"); one whose plugin version changed stays `interrupted` but resumes only from the start (OQ-5).
- **Activate**: lazily, on the first matching activation event. The plugin coordinator starts a host process and calls `activate`.
- **Idle shutdown**: stop the host after 5 minutes without calls (configurable). Contributions stay registered because they come from the manifest.
- **Disable** (no restart): cancel running tasks of the plugin, stop the host, hide its contributions in the UI.
- **Enable** (no restart): show its contributions again; the host starts lazily.

**Restart.** A restart is a controlled exit of the server process with an exit code that means "restart" (75). In Docker the container restart policy (`restart: unless-stopped`) starts it again. Restart is behind the `ApplicationLifecycle` port, so the desktop app can restart in its own way. Two modes:

- **Restart now**: running jobs are cancelled in a controlled way and become `interrupted` (resumable after the restart), then the server exits.
- **After jobs finish**: the server stops starting new jobs (queued jobs wait and are shown as waiting for the restart), and exits when the running jobs have finished. A scheduled restart can be cancelled; queued jobs then start normally.

**Interfaces.** Plugin package management is behind the `PluginPackageManager` port. Its operations return whether a change takes effect after a restart or immediately, so live installation can be added later by replacing the adapter only, without changes in use cases, contracts or the UI (which shows pending changes only when there are any). The hosting strategy is behind the `PluginHostPool` port (process mechanics) used by the plugin coordinator in the application layer, which implements `PluginGateway` for use cases. The default is one process per plugin. A shared host (for example one process with one `worker_thread` per plugin) must be possible later by replacing the adapter only.

### 8.5 SDK surface (`@fdash-app/plugin-sdk`)

```ts
import { definePlugin } from "@fdash-app/plugin-sdk/server";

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

**Compatibility** (D3, ADR-0020). The plugin API is `0.x` and marked `experimental` (`PLUGIN_API_STABILITY`) until fdash v1. At activation in a host, and at the start of every plugin task or operation sandbox, the host sends `hello { hostVersion, apiVersions, capabilities }` and the plugin answers `helloReply { apiVersion, requires, uses }`; a missing required capability stops the plugin with a clear message. Capabilities (`commands`, `columns`, `tasks`, `kv.global`, `kv.user`, `vfs.provider`, `operation.streams`, `frame.v1`) are append-only; a new feature raises the API version (8.9), and a capability names what a host may lack or switch off (for example `operation.download` for the download role, ADR-0033, and the rendition capability, ADR-0034). The runtime interface behind these calls is defined in WIT; the SDK's TypeScript types are generated from it and expose no Node types, so the protocol stays neutral to the core's language (OQ-6). Every call into plugin code carries the caller (`{ userId, displayName }`, always the owner in v1), and the key-value store has the scopes `global` and `user` (`kv.get`, `kv.set`, `kv.delete`, `kv.list` with `{ scope, key, value? }`). File content is never inline in plugin RPC: `vfs.read` and `source.read` return a binary `streamId` (ADR-0014).

- Command handlers must be short and return an **action**: `showMessage`, `openForm` (JSON Schema form; the result is passed to a follow-up handler), `startTask`, `submitPlan` (always previewed), `openPath`, `createDraft` (a plan template that waits on the jobs bar until Start, with capability `jobs.drafts`; ADR-0027), `none`.
- Task results are `{ plan?, report? }`. A report is a table (`columns`, `rows`) rendered by the core.
- The SDK exposes only types from `contracts`. Plugins never see core internals.

### 8.6 Declarative UI contributions

- **Commands** with placements: `contextMenu`, `toolbar`, `actionDialog` (shown when a selection is dropped onto a tab and under "More" on mobile), `palette`. A command may recommend default keys (`"keys": ["Alt+F5"]`). Keys belong to the keymap, not to the plugin: the recommendation is applied only when the chord is free, a conflict is shown in the keymap settings, and the user can remap or remove it. On mobile, plugin commands appear under "More". A command may name an `icon`, an SVG file in the plugin folder, sanitised by an allow-list when the plugin loads (a refused or missing icon fails the plugin with the reason) and drawn as a CSS mask in the text colour; every plugin command carries a small puzzle badge, and one without an icon gets a generic plugin command icon (owner decision 2026-12-21, ADR-0026). A command (built-in or a plugin's) may list `variants: [{ when, title?, icon? }]`, at most 8: the first whose clause holds replaces its title and icon everywhere it shows, while its id and keys never change ("Show hidden files" or "Hide hidden files"; owner decision 2026-12-21, ADR-0025).
- **Command categories** (owner decision 2026-12-21): a command may name a `category`, a shared short id not prefixed with the plugin id (`"category": "archive"`), so commands of several plugins with the same category (a zip and a 7z plugin) share one submenu. A plugin may declare categories in `contributes.categories` as `{ id, title, icon? }` (the icon an SVG file in the plugin folder, sanitised like command icons). fdash ships well-known categories with translated titles and icons (`archive` "Archive", `checksum` "Checksums"); a well-known category wins over any plugin's declaration, between plugins the first by plugin id wins, and a clash is a warning in the log, never a failure; a category nobody declares takes a title made from its id (`my-tools` "My tools"), also with a warning. Both fields are optional, so a manifest without them loads unchanged. In menus a category with two or more visible commands is a submenu, one with a single visible command shows that command in the menu itself (see 11.6); the keyboard shortcuts page and a command palette list commands flat as "Category › Title".
- **VFS providers**: `{ id, label, extensions, signatures? }`. Enter opens a file as a read-only mounted root (5.1) only when its extension matches and, when the provider declares signatures, one of them matches too (a `.zip` that is not a zip is not opened). Signature matches rank first, then declaration order; the best match opens. A file whose signature matches but whose extension does not (a `.docx`, `.epub` or `.jar` is a zip) is offered only under "Open as", together with the other matching providers (`detectVfsProviders` returns `{ onEnter, openAs }`).
- **Operations**: `{ id, title, output: "file" | "directory", form? }`, run as `pluginOperation` plan steps (5.3); `output` says what every declared output of the operation is. The plugin's command opens the form and returns a plan (`submitPlan`) with the operation and its declared outputs; the core previews and executes it. An operation with `output: "file"` may declare the **download role** `download: { label, extension, mime }` (with the capability `operation.download`): it packs its inputs into one file a browser can receive, and the core's folder and selection download uses it (ADR-0033). The core finds such operations by the role, never by a plugin id; with several, the user's remembered choice wins, else a third-party plugin before a built-in one, then by plugin id.
- **File types** (OQ-7): a plugin declares type ids (for example `text`, `archive`) with their extensions, MIME types, an SVG icon and an optional badge, separately from viewers; viewers name the type ids they open, so disabling a viewer never removes an icon. Types and icons are declarative, resolved by a pure `web-core` function (no plugin code runs per row); icons render as an image or CSS mask, never inline SVG. Precedence: the user's choice, then plugins, then the built-in "File types" plugin; the core itself distinguishes only folder, file, symlink, broken symlink and a file inside a mount. Storing and editing the user's choice waits until a second plugin declares file types (third-party plugins win until then); Settings show a read-only "File types" overview of the types, their extensions and MIME types, icon, plugin, viewers (default marked) and download formats (OQ-11).
- **Renditions** (ADR-0034): a plugin may declare the rendition role for file types, extensions or MIME types, through a server-side operation with a new capability. The core asks for a file "at most N pixels on its longer edge, as one of these raster formats" and gets the image bytes (WebP, JPEG or PNG, never SVG) and optionally a placeholder named by its format (`{ format: "thumbhash", value }`, about 25 bytes). Phase 1 accepts only fixed sizes of the longer edge (128, 256, 512, 1024, 2048), one table in the core's size policy (`RenditionSizePolicy`); the wire format, the cache key and the plugin interface already carry any size. With several rendition plugins the user's choice and the usual order decide, like viewers.
- **When clauses** (ADR-0025): a tiny safe expression language over context keys (`WHEN_CONTEXT_KEYS`, append only: `selectionCount`, `targetCount`, `targetKinds`, `targetExtensions`, `rootWritable`, `layout`, `input`, `host`, platform capability keys such as `canRevealInOs`, and more; `selectionKinds`, `fileExtensions` and `pointer` are accepted as aliases). The parser and evaluator live in `@fdash-app/contracts` (`src/when/`), because the server parses every clause when it loads a plugin and fails a plugin whose clause does not parse; `web-core` computes the context values from its model. Unknown keys are logged once and never match. A plugin command whose clause is false is hidden, not disabled (owner decision 2026-12-21). Never use `eval`.
- **Columns**: `{ id, title, type: "text" | "number" | "date" | "badge" }`. Values are computed by the plugin host in batches and cached by `(path, mtime, size)`.
- **Forms**: a JSON Schema subset (string, number, boolean, enum, array of strings) rendered by core components. Plugins may generate the JSON Schema from zod.
- **Plan preview**: a core component listing every operation as "before → after" with a checkbox per operation, so the user can deselect wrong items before execution.
- **Reports**: a core table component.
- **Viewer pages**: `{ id, title, page, extensions?, mimeTypes?, mobile }` (8.7); viewers may also name file types (OQ-7).
- **Pages in tabs**: `{ id, title, page, mobile }`, opened by a command that names one (ADR-0038).
- **Several viewers for a file** (owner decision, decisions-log 2026-12-22): F3 opens the default viewer: the user's "Always use for .ext" choice (user setting `defaultViewers`) while that viewer still opens the file, else the most specific match (extension, then exact MIME type, then a MIME wildcard such as `text/*`, then file type), on a tie a third-party plugin before a built-in one, then by plugin id and declaration order. "Open with…" in the file menu lists every matching viewer, default first, and then Download; an open viewer switches with "Open with another viewer". Viewers with `mobile: false` are left out on touch input.

### 8.7 Custom plugin UI

**Described screens** (ADR-0050). A plugin can describe a screen as data (tables, fields, buttons, details beside a list, steps), and fdash draws it as its own part, on a computer and on a phone. Its server code answers what the user does; the plugin ships no HTML or JavaScript for it. This is the first choice for lists, forms and guides. A web page, below, is for what the elements cannot say.

**Web pages in sandboxed iframes.** A plugin that needs its own UI in a slot (`viewer` for F3, matched by MIME type or extension; `tab`, a page of its own in a tab, opened by a command with the marked files) ships a plain HTML page with its JavaScript in `ui/`. fdash shows it in an `<iframe sandbox="allow-scripts">` loaded from the same origin through the URL from `CoreClient.pluginAssetUrl` (14.1); the sandbox gives it an opaque origin, so it cannot read cookies, call the API or touch the app's DOM.

- **Messages only.** The page talks to fdash only through `postMessage`, wrapped by `@fdash-app/plugin-sdk/web` (bundled into the page): calls into the core, the file to display, and what changes while the page is open (theme, language, keys and settings, its jobs, dropped files, focus). The calls are a fixed table (`FRAME_RPC` in `contracts/src/plugins/frame-protocol.ts`) with a params and a result schema per method: `listDirectory`, `stat`, `file.url`, `invokeCommand` (the page's own plugin commands), `openPath`, `showMessage`, and `viewer.showing { path }`, by which a viewer that steps to another file of the folder it was opened in reports it, so fdash updates the name of the viewer's tab and puts the cursor of the tab it came from on that file (OQ-12). A viewer page also asks the core, over the frame protocol, for the URL of a rendition of the size it needs and loads the original only when zoomed past it (ADR-0034). Both sides validate every message, including params and results, and drop invalid ones. The host accepts a message only when `event.source` is that frame's window, because the opaque origin (`null`) identifies nobody.
- **Viewers are tabs** (ADR-0038). A viewer opens as a tab in the inactive panel, in the single layout behind the tab it came from. Several can be open, they are restored with the workspace and are never part of a tab set. A page may save its view state (at most 16 KiB) and gets it back when it is loaded again. The tab of a viewer or of a plugin, a described screen as well as a web page, can move to a window of its own and back. What the user was doing goes along, and the dialogs, questions and progress of the plugin's work show in that window. Closing the window closes the tab.
- **Text files of any size** (ADR-0051). The text viewer shows files of any size. It loads only the text around the view, its scrollbar stands for the whole file, and the core searches and counts lines.
- **File content by capability URL.** File content never travels in messages. `file.url` returns `{ url, expiresInSeconds }` (at most 3600): a short-lived, read-only capability URL for one file, served by the core over HTTP with `Range` support, `Access-Control-Allow-Origin: *` and no cookies, so a viewer streams even a large video directly. Frame calls that read files (`listDirectory`, `stat`, `file.url`) are allowed only when the manifest grants `permissions.fs`.
- **Theme.** fdash passes its theme as CSS custom properties (colours, fonts, sizes) at start and on every change; the SDK applies them to the page.
- **Keys and focus.** Shortcuts owned by the app (Escape, F3, tab switching and the others fdash lists at start) are forwarded by the SDK from the iframe to fdash. The iframe may receive focus and hands it back explicitly.
- **No framework required.** Plugins do not use React or anything else from fdash; replacing the fdash frontend framework does not break plugins. Each page declares in the manifest whether it supports touch layouts (`"mobile": true | false`).
- Pages and assets are served with `Content-Security-Policy: sandbox allow-scripts` plus the strict policy, and immutable cache headers, so opening a page URL directly in a tab never runs plugin code with the app's origin.

### 8.8 Permissions and trust

- Permissions declared in the manifest are shown at install time and enforced by the API surface: tasks get a read-only VFS, `t.http` only reaches allowlisted hosts, and there is no write API at all (writes go through plans, and plugin operations write only declared outputs through core streams).
- VFS provider code reads only the mount's source file, always through the core: over `source.read` in the plugin host, and as streams served by the worker in a plugin sandbox process (ADR-0013). Operation code reads only its inputs and writes only its declared outputs, both as streams. The sandbox has read access to its plugin directory only and no write or network access, so the rule does not depend on the plugin's good behaviour.
- Plugin pages: the browser enforces the iframe sandbox, the CSP and the frame RPC rules above, but it cannot enforce `permissions.network` for a page that navigates its own frame to another URL (CSP has no reliable navigation control). The install dialog says so; network allowlists are enforced for server-side code only.
- Process isolation is **not** a security sandbox. Plugin code could call Node APIs directly. Mitigation: start plugin hosts and plugin task workers with the Node.js permission model (`--permission` with explicit `--allow-fs-read` and `--allow-fs-write` limited to the plugin directory and its data folder) if the chosen Node LTS supports it in a stable form. Record the decision in an ADR.
- The UI states the trust model clearly: install only plugins you trust.
- Settings marked `secret` are write-only from the browser's point of view: they are never sent back to the UI after saving.

### 8.9 Versioning

- The plugin API has a version of its own (semver; owner decision 2026-12-25, ADR-0020), and every change that affects plugins raises it. Until fdash v1 it is `0.x` and `experimental`: a breaking change raises the minor version, an addition or a fix that a plugin can notice raises the patch. What a host may lack or switch off is negotiated as capabilities in the handshake (8.5).
- An SDK has its own version and says which API version it is made for.
- The manifest's `api` range is checked at install and at startup; incompatible plugins are disabled with a clear reason.
- CI runs all built-in plugins against the current SDK (contract tests).

### 8.10 Failure handling

- Host crash: two restarts with backoff (1 s, then 5 s); the third crash within 10 minutes disables the plugin and notifies the user (OQ-14 A, decided under owner delegation 2026-12-22).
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

(Since M5 the built-in plugin `archive-zip` covers zip archives with these four actions (browse, copy out, pack, unpack), added at the owner's request, STATUS "Owner requests during M5" 2026-12-21; the scenario still defines what the SDK must make possible for other formats.) A future plugin works with archives like Total Commander. It must need no core changes beyond sections 5.1, 5.3 and this section; the SDK contract tests for M5 include a fake archive plugin that goes through all four actions:

1. **Browse**: Enter on a file whose extension the provider declares (confirmed by its signature) opens it as a mounted root, and "Open as" offers providers whose signature matches another extension; Backspace at the mount's root returns to the folder holding the archive; the path bar shows the source chain. Archives inside archives open the same way.
2. **Copy out**: F5 from an archive is an ordinary copy job with the plugin's provider as source, executed in the worker. F6 (move) out of an archive is not offered, because mounts are read-only in v1.
3. **Pack**: Alt+F5 (plugin command, recommended key) asks for options (form) and returns a plan with one `pluginOperation` whose declared output is the new archive.
4. **Unpack**: Alt+F9 returns a plan with a `pluginOperation` whose declared output is the target folder (a write scope).

Enter, Backspace and F5 are the core's open, parent and copy commands, which work in mounted roots without plugin commands. Alt+F5 and Alt+F9 belong to the plugin's commands; the defaults are recommendations in the manifest and remappable. On mobile all of them are under "More" or the normal tap and back gestures. The plugin is pure JavaScript or WebAssembly (14.1).

---

## 9. Transport: HTTP and WebSocket API

All routes are under `/api/v1`. Request and response bodies are zod schemas from `@fdash-app/contracts`; an own contract-driven route layer registers each route from its contract, and requests are validated against the contracts; responses are validated in debug builds, tests and with `FDASH_VALIDATE_RESPONSES=1` (ADR-0040, 7); the web client imports the same schemas (no code generation). Paths in bodies use the structured form `{ rootId, mount?, segments[] }`; paths in query strings use the escaped text form (`/media/a.zip//acme-zip.zip:/dir`, 5.1).

Every contract schema converts losslessly to JSON Schema (`z.toJSONSchema`, input and output side); a test walks all schemas and fails on constructs that do not convert (refinements, transforms, regex flags), so black-box clients and generated documentation can follow later (C2).

**Versions** (C3, ADR-0015). Every response carries `x-fdash-api-version` (semver of the HTTP and WebSocket contracts, `API_VERSION`) and `x-fdash-build`. A client whose API major version differs reloads itself at once (at most once per server build and session); a different build with the same API makes the UI offer a reload.

**Idempotency** (B3, ADR-0017). Mutating requests may carry `Idempotency-Key` (`[A-Za-z0-9_-]{8,128}`), unique per user action. A repeat with the same key and request within 10 minutes returns the original outcome; the same key with a different request is `CONFLICT`. Submitting the same plan id twice returns the existing job. An upload under an idempotency key remembers only a success, so a retried upload after a failure runs again (STATUS C-46, accepted under owner delegation 2026-12-20).

| Method and path | Purpose |
|---|---|
| `GET /me` | Current user (in v1 always the single built-in user) |
| `GET /roots` | Configured roots, in the desktop app also the drives that are there, and capabilities |
| `GET /root?path=` | The root a path is in, also a mounted one (opened on demand, for example for a tab restored after a restart) |
| `GET /mounts/providers?source=` | VFS providers that can open a file as a folder, best match first |
| `POST /mounts` | Open a file as a folder `{ source, providerId? }`; returns the mounted root |
| `GET /fs/list?path=&hidden=&cursor=&limit=&filter=` | Directory listing `{ entries, complete, cursor? }` (C5); v1 returns everything with `complete: true`; `filter` applies the type-to-filter rule before paging (owner decision 2026-12-21, 11.6) |
| `GET /fs/parse?path=` | The structured form of a path text; reads nothing, so a typed or addressed path that does not exist can still be opened and show the listing's error (owner decision, decisions-log 2026-12-21; 11.12) |
| `GET /fs/stat?path=` | Single entry |
| `GET /fs/content?path=&disposition=inline\|attachment` | Preview or download, supports `Range` |
| `PUT /fs/upload?dir=&name=&conflict=` | Streamed upload of one file outside a job; `name` is one segment in canonical text form (kept, no longer used by the web app; ADR-0029) |
| `POST /jobs/upload` | Create an upload job (owner decision 2026-12-21, ADR-0029) `{ targetDir, files: [{ path, size }], folders, conflictPolicy: "ask" \| "overwrite" \| "rename" }`; answers `{ outcome: "started", job }`, or with `ask` and existing names `{ outcome: "exists", files }` and creates nothing |
| `PUT /jobs/:id/files/:index` | Stream one file of an upload job, in order; a file already received answers the job again |
| `POST /plans/transfer` | Build a copy or move plan `{ kind, sources[], targetDir, conflictPolicy }`; returns the stored plan with its id |
| `POST /plans/mkdir`, `POST /plans/folders`, `POST /plans/rename`, `POST /plans/delete` | Build other core plans (`folders`: a folder tree in one plan) |
| `GET /plans/:id`, `DELETE /plans/:id` | Read a pending plan for preview; discard it when the preview is closed |
| `POST /jobs` | Submit a stored plan `{ planId, excludedOperations?: number[] }` and create a job |
| `POST /jobs/drafts` | Create a clipboard draft `{ kind: "copy" \| "cut", sources[] }` |
| `POST /jobs/drafts/:id/add` | Add sources to an existing draft |
| `POST /jobs/drafts/:id/paste` | Paste `{ targetDir, conflictPolicy }` |
| `POST /jobs/drafts/:id/start` | Start any job waiting for it `{ targetDir, conflictPolicy? }` (a clipboard draft is pasted, a plan template runs with its own policy; ADR-0027) |
| `GET /jobs?status=`, `GET /jobs/:id` | Job list and detail |
| `POST /jobs/:id/cancel`, `POST /jobs/:id/answer`, `POST /jobs/:id/resume` | Job control |
| `POST /jobs/:id/retry` | Run a failed plan job's plan again as a new job (5.4; owner decision, decisions-log 2026-12-21); a repeat answers the same retry |
| `POST /jobs/clear-finished` | Remove the user's done and cancelled jobs from the history; failed jobs stay (owner decision, decisions-log 2026-12-21) |
| `POST /jobs/download`, `GET /jobs/:id/download` | Create a download job `{ sources, pluginId, operationId }` for a folder or a selection, then fetch it: the response streams the plugin's packed output with its declared MIME type as an attachment (ADR-0033) |
| `DELETE /jobs/:id` | Discard a finished, interrupted or draft job |
| `GET /plugins`, `POST /plugins` (the package as the raw request body, `?name=`; C-106), `POST /plugins/:id/enable`, `POST /plugins/:id/disable`, `DELETE /plugins/:id` | Plugin management. `GET /plugins` returns each plugin with its pending change (`install`, `upgrade` with the target version, `remove`) and whether a restart is required. `POST /plugins` and `DELETE /plugins/:id` stage a change and report when it takes effect (`afterRestart`). An install takes two calls (OQ-4): `POST /plugins` uploads the package and answers `{ token, pluginId, version, permissions }` for the permission dialog, and `POST /plugins/staged/:token/confirm` commits it to the pending area; an unconfirmed package expires |
| `DELETE /plugins/:id/pending` | Cancel a plugin's pending change |
| `GET /system/restart` | Restart state: whether changes are pending, whether a restart is scheduled (mode `afterJobs`) or in progress, and how many jobs are still running |
| `POST /system/restart` | Restart `{ mode: "now" \| "afterJobs" }` |
| `DELETE /system/restart` | Cancel a scheduled restart |
| `POST /plugins/:id/commands/:commandId` | Invoke a command `{ context }`, returns an action |
| `POST /plugins/:id/columns/:columnId` | Compute column values for a batch of paths |
| `GET /plugins/:id/:version/assets/<file>` | Plugin pages and assets for sandboxed iframes; `Content-Security-Policy: sandbox allow-scripts` plus the strict CSP, immutable cache headers |
| capability URL from frame `file.url` (M5) | Read-only content of one file for a plugin page: short-lived, `Range`, `Access-Control-Allow-Origin: *`, no cookies (8.7) |
| `GET /me/settings`, `PATCH /me/settings` | Personal settings of the current user: `{ revision, settings }`, the revision also as `ETag`; a patch is a subset of settings sent with `If-Match: "<revision>"` and fails with `CONFLICT` (`details.currentRevision`) when the revision is stale (D2, ADR-0019) |
| `GET /me/data/:key`, `PUT /me/data/:key`, `PUT /me/data/:key/:id`, `DELETE /me/data/:key/:id` | Per-user data that feature modules declare (ADR-0032; replaces `/me/tab-sets`, saved tab sets are the collection of the tab sets module): a document with its revision or a collection's items, each with its own revision; saving a document and deleting an item name the revision they are based on in `If-Match` (an item is created without `If-Match`); a value is checked with its key's schema and size limit |
| renditions (ADR-0034) | Placeholders and rendition state of the rows in view in one batch request (not in the listing), and renditions served through capability URLs with long-lived caching; route names follow when built |
| `GET /plugins/:id/settings`, `PATCH /plugins/:id/settings` | Plugin settings (`secret` values are write-only) |
| `GET /health` | Health check (no auth) |

While a restart is scheduled, `queued` jobs are returned with `holdReason: "restart"` (the domain status stays `queued`), and submitting a job is accepted but the job waits.

Plans are always built and stored on the server (core plans by the `/plans/*` endpoints, plugin plans by plugin tasks) and submitted by id. The client can only exclude operations, never edit or inject them, and the server validates the plan again at submission. Plans live only in memory with expiry and caps from `fdash.toml` (section 10.4); an unknown or expired plan id returns `PLAN_EXPIRED`.

Errors use one shape: `{ "error": { "code": "NOT_FOUND", "message": "...", "details": {} } }` with codes from `DomainError`.

**WebSocket `/api/v1/events`**

- **Handshake and envelope** (C4, ADR-0015). The client's first message is `hello { apiVersion, lastSeq? }`. The server answers `welcome { apiVersion, build, resumed }` and then either replays the events after `lastSeq` from a short buffer or sends `resync`, after which the client reloads its state over HTTP (v1 may always answer `resync`). Every server message is an envelope `{ seq, type, version, payload }`: `seq` grows by one per event on this connection (STATUS C-41, accepted under owner delegation 2026-12-20: events are routed per user, so a counter per server instance would show gaps), `version` is the payload schema version, so payloads can evolve without breaking older clients. A gap in `seq` makes the client resync.
- Client to server: `hello`, `mounts.inUse { paths[] }` (the paths the client's tabs show, sent whenever the set of mounts among them changes; a disconnect releases them). Folders are not watched (OQ-17): the client reloads listings after jobs, on reconnect and when the window gets focus. Each listing inside a mount looks at the outermost source file; a change of that file closes the mount with reason `sourceChanged`.
- Server to client (payloads): `welcome`, `resync`, `job.updated { job }`, `job.progress { id, progress }` (throttled), `job.question { id, question }`, `plugins.changed`, `settings.changed { revision }`, `job.removed { id }` (a job was deleted, owner only; STATUS C-42, accepted under owner delegation 2026-12-20), `userData.changed { key, id?, revision? }` (owner's clients only; ADR-0032), `system.restart { state }` (restart scheduled, cancelled or starting; the client shows the restart overlay when it starts), `mounts.closed { roots, reason }` (root directories of mounts closed while possibly in use because their plugin became unavailable, their source changed or the provider failed; tabs move to the folder of the outermost source).
- The client reconnects with backoff and sends `hello` with its `lastSeq`. After a restart it reconnects the same way and reloads its state over HTTP, not the page, when the server reports a different start id (STATUS C-40, accepted under owner delegation 2026-12-20); a new build offers or forces a page reload as above (ADR-0015), and the restart overlay reloads the page (11.11).

---

## 10. Persistence

State lives in four places, chosen by how the data behaves. Every store is behind an application port, so any of them can be replaced later without touching use cases.

**Until the v1 release** (owner decision, decisions-log 2026-12-21; the 0.9 release keeps it): stored shapes (user JSON files, the SQLite schema) may change without migrations and stored data may be discarded. The format's version is bumped; data in an older version is not migrated but moved aside (`*.old`, the SQLite file likewise) with a logged warning, and the store starts empty. At v1 all migrations collapse into one baseline version and the migration rules below apply again. (Applying this to `fdash.db` is still open, STATUS "Open questions".)

### 10.1 Instance configuration: `/config/fdash.toml` (read-only for the app)

Settings that apply to the whole instance and belong to the administrator: roots, job concurrency and limits, retention, plan store limits, upload limits. Edited by hand; the app only reads it at startup (section 13). The file has `version = 1`; a file without `version` is read as version 1, older versions are migrated in memory before validation, and a newer version stops startup with a clear message (D1, ADR-0018). It is TOML (owner decision 2026-12-26); the former `fdash.yaml` is not read or converted, only a log warning names it. It is never edited from the UI, and nothing in it is duplicated in UI-editable settings.

### 10.2 JSON files in `/config` (small, rarely written)

| Data | File | Owner |
|---|---|---|
| Personal settings: date and size formats, theme, custom keymap, default conflict policy, new-tab start location, default view and sort, show hidden files, home folder | `/config/users/<userId>/settings.json` | user |
| Per-user data of feature modules (saved tab sets, bookmarks, a module's remembered choices), one file per declared key, envelope `{ schemaVersion, revision, value }` (ADR-0032) | `/config/users/<userId>/<key>.json` (`settings` is reserved for the core) | user |
| Plugin state: enabled, crash count, disabled reason, installed version | `/config/plugins/state.json` | global |
| Installed plugin packages | `/config/plugins/<id>/<version>/` | global |
| Plugin settings (including `secret` values) | `/config/plugin-data/<id>/settings.json` | global |

Rules for JSON files:
- Only the server process writes them, always atomically (write to a temporary file in the same directory, `fsync`, rename).
- Every file carries a `schemaVersion` and is read through one mechanism in `fdash-adapters` (ADR-0018): older versions are migrated one step at a time, then validated; a missing `schemaVersion` is version 0 (written before versioning).
- Settings and tab sets carry a `revision` that grows by one on every change; a change based on a stale revision fails with `CONFLICT` (D2, ADR-0019). Per-user data of modules carries revisions the same way: a document one revision, each item of a collection its own, taken from a counter of the user's file so that a deleted and re-created item never repeats a revision (ADR-0032).
- A per-user data file whose key no module declares (an orphan of a removed feature) is reported with a warning at startup and never deleted (ADR-0032).
- An invalid file stops startup with a clear message naming the file and the problem. The app never silently overwrites a file it could not parse.
- The files may be edited by hand only while fdash is stopped. The app does not watch them.
- In v1 the only `userId` is `owner`.

### 10.3 SQLite: `/config/fdash.db` (`rusqlite`)

For data that needs transactions, crash safety or volume.

| Table | Content |
|---|---|
| `jobs` | id, kind, status, owner_id, label, plan_json, draft_json, task_json, progress_json, error_json, attempt, created_at, started_at, finished_at, expires_at (drafts), retried_as (decisions-log 2026-12-21) |
| `job_steps` | job_id, seq, ref (step ref in canonical segment text; its format version is stored with the job), operation_index, source, target, status, bytes, error_code; index on (job_id, status) |
| `job_logs` | job_id, ts, level, message (capped per job) |
| `plugin_kv` | plugin_id, scope (`global` or `user`), owner_id (empty for `global`), key, value_json, updated_at; primary key (plugin_id, scope, owner_id, key) (D3, ADR-0020) |
| `schema_meta` | schema version for migrations |
| rendition placeholders | ThumbHash placeholders (tens of bytes) under the rendition cache key (ADR-0034; table defined when built) |

- SQLite through `rusqlite` with its bundled SQLite; hand-written SQL behind repositories in `fdash-adapters`, rows validated when read; migrations as numbered SQL applied at startup.
- WAL mode, `busy_timeout` set, foreign keys on. Only the server process opens the database.
- JSON columns (`plan_json`, `draft_json`, `task_json`, `progress_json`, `error_json`) are versioned formats like the JSON files (ADR-0018). An interrupted job whose stored plan or task cannot be decoded stays `interrupted` with `notResumable { reason }` instead of stopping startup.
- Finished jobs are pruned after `jobs.retentionDays`; drafts expire after `jobs.draftExpiryHours` (both in `fdash.toml`).
- `/config` must be on a local disk; SQLite locking is unreliable on NFS or SMB.

**Rendition cache** (ADR-0034): rendition bytes are stored under `/config/cache/renditions`, never in the user's folders, with a size limit (default 1 GiB, configurable) and least-recently-used eviction. The cache key holds the file's path, size and mtime, the plugin id and version, the size and the format, so a changed file or plugin gets new renditions without explicit invalidation.

### 10.4 Memory only (lost on restart by design)

**Plans** are kept only in memory in a `PlanStore` (port in `application`, in-memory adapter):
- A plan lives from the moment it is built until it is submitted as a job (then it is copied into the job record), discarded by the client, or expired.
- Expiry: `plans.ttlMinutes` after the last access (default 30).
- Caps: at most `plans.maxPerUser` pending plans per user (default 50) and `plans.maxTotalMegabytes` in total (default 50); when a cap is exceeded the least recently used plans are evicted.
- A periodic sweep removes expired plans. Closing a preview dialog without confirming deletes the plan immediately (`DELETE /plans/:id`).
- A plugin task that produced a plan stores the `planId` in its job result. If the plan has expired or the server restarted, the job shows "plan expired, run again" and submission fails with `PLAN_EXPIRED`.
- Pending plans hold no locks and block nothing. Every plan is validated again against the current disk state at submission.

**Running uploads** (owner decision 2026-12-21, ADR-0029): an upload job's list of files and its file in flight live only in memory while it runs; the `jobs` row keeps its label, status and progress. After a restart such a job is `failed` with `UPLOAD_INTERRUPTED` (its bytes are in the browser), and an upload idle for 10 minutes with no file in flight is failed by the maintenance pass. Upload jobs follow `jobs.retentionDays` and Clear finished like every job.

**Running downloads** (ADR-0033): a download job's file name and MIME type live in memory while it runs; its bytes are never written to disk. A restart fails active and queued downloads with `DOWNLOAD_INTERRUPTED`, and a download not fetched within 2 minutes fails the same way.

**Mounts** (archives opened as folders) are memory only. A path inside a mount names its source and provider, so tabs and interrupted jobs recreate the mount after a restart; an archive that is gone or a plugin that is disabled leaves the tab at the source's folder with a message.

Also memory only: idempotency keys of mutating requests (10 minutes, at most 10,000; ADR-0017), the WebSocket replay buffer, computed plugin column values (bounded cache keyed by path, mtime and size) and directory listings (never cached on the server).

### 10.5 Browser (per device)

The current workspace (open panels, tabs, selection), layout and input overrides are stored per device in browser storage, wrapped in `try/catch` and behind the `Storage` port. The workspace comes back after a reload (owner decision 2026-12-20): both panels' tabs with folder, lock, cursor, sort and view options, each panel's active tab and the active panel; tab history and selections are not stored. The restore creates no history entries; the address's folder, when it names one, then opens in the active tab as before (the bare page `/` names none and keeps the restored workspace; `?path=/` opens the roots overview), and a restored folder that no longer exists shows the usual error. Named tab sets live on the server (10.2) so they are shared across devices.

---

## 11. Frontend

### 11.1 Layering

```
packages/web-core/src/          (no React, no DOM globals)
  workspace/   Pure model and reducers: panels, tabs, history, selection, cursor, sort, view mode
  commands/    Command registry, when-clause context values (parser and evaluator in contracts, ADR-0025), built-in command definitions
  keymap/      Keymap model, default keymaps, conflict detection
  targets/     TargetResolver
  layout/      Layout and input policy (breakpoints, hysteresis, overrides)
  gestures/    Gesture thresholds and pure gesture classification logic
  ports/       CoreClient, Storage, Platform, Clock interfaces
  modules/     Optional features, one folder each, and registry.ts with each module's enabled flag (ADR-0031)

apps/web/src/
  infrastructure/  HttpWsCoreClient (implements CoreClient), browser Storage, web Platform
  features/        Feature modules wiring web-core, TanStack Query and ui-kit: panel, tabs, jobs, clipboard, plugins, settings, viewer
  ui/              App shell, pages, layout components
  modules/         The app half of each optional feature (state, UI, strings) and registry.ts (ADR-0031)
  main.tsx         Composition root of the web app
```

**Features are modules** (owner decision 2026-12-21, ADR-0031). A part is core when the app is not a working file manager without it or other parts depend on it; everything else is optional behaviour on core APIs, built as a module: one folder per side (`packages/web-core/src/modules/<name>/`, `apps/web/src/modules/<name>/`, and `packages/contracts/src/modules/<name>/` with its `defineUserData` declaration when it keeps per-user data, ADR-0032), reached only through its `index.ts`, wired in by one line in each side's `modules/registry.ts`. Switched off, a module contributes nothing (no commands, keys, menu or action bar entries, UI, strings or reaction to typing); removing it means deleting its folders, its registry lines and its e2e specs and page objects, and `pnpm check:module-removal <name>` proves the rest still builds and passes. The shell and the layouts offer only generic extension points (commands, typed text, a listing narrowing, a panel footer, the end of a path row, sections of the places view, overlays, entries of the fixed menus and the action bar, default keys and strings), never props or branches for one feature. Approved split: core is the workspace model, listing, navigation, file operations and jobs (including the jobs bar and list), clipboard, upload and download, keyboard and commands, status messages, settings, plugins, the layouts and ui-kit; features are type to filter, bookmarks with the hotlist, tab sets, menu categories, the edge swipe to the places page, pull to refresh, the share target, Retry, Clear finished and job times. The right-button setting stays core (OQ-8, ADR-0031 amended). Folder download is the module `folder-download` (ADR-0033).

Rules:

- React components never call `CoreClient`, `fetch` or storage directly. They use feature hooks, which use TanStack Query and `CoreClient`, and they trigger behaviour by dispatching command ids.
- What a command does, how the target is resolved and which layout applies are decided in `web-core` and unit tested without React or a DOM.

### 11.2 Workspace model

```ts
interface Workspace { panels: [Panel, Panel]; activePanel: 0 | 1; }
interface Panel { id: string; tabs: Tab[]; activeTabId: string; }
interface Tab {
  id: string;
  path: VfsPathDto;               // structured path, also inside a mount (5.1)
  history: { back: VfsPathDto[]; forward: VfsPathDto[] };
  selection: EntryNameDto[];      // entry names (string or { bytes }), compared with sameName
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

`Command { id, titleKey, icon?, when, variants?, run(ctx) }` (`variants` change title and icon by state, 8.6, ADR-0025). Every action has an icon and a title (owner decision 2026-12-20): `icon` names the icon by meaning, a bar draws the icon alone (named by the title), every menu (file context menu, tab, path, More, Sort, Selection, hotlist) draws the icon before the title; every built-in command that a menu, a bar or the header lists has its own icon, and a plugin command draws its own SVG icon, else a generic one, always with the plugin badge (8.6, ADR-0026). The keymap maps key chords to command ids. Shortcuts are ignored while focus is in a text input, except Escape. Chords are matched on `KeyboardEvent.code` (physical key), not on `key`, so they work with any keyboard layout and with macOS Option combinations.

Browsers reserve some shortcuts in a normal tab (for example Ctrl/Cmd+T, Ctrl/Cmd+W, Ctrl/Cmd+N, Ctrl/Cmd+Tab), so the defaults avoid them. Function keys have browser defaults too (F5 reload, F3 find, F7 caret browsing); the app calls `preventDefault` and the end-to-end suite verifies this in Chromium. A clickable function-key bar at the bottom of the desktop layout works as a fallback and for discoverability; each of its buttons shows the key, the command's icon and its title ("F5 [icon] Copy"), icon and text (owner decision 2026-12-20).

Default desktop keymap (all remappable, conflicts detected):

| Keys | Command |
|---|---|
| Tab, Shift+Tab | Switch active panel, from a file list and from a viewer; with one panel, in a window of its own and in a plugin's page they keep the browser's meaning |
| Alt+F10 | Focus the buttons of the active panel (two panels); the arrow keys walk them, Escape goes back |
| Enter | Open entry (a file a VFS provider can open is mounted as a folder; any other file opens in its default viewer, else "Open with…", which also offers Download; never a silent download; owner decision, decisions-log 2026-12-22) |
| Backspace | Parent directory (at a mount's root: the folder holding the archive) |
| Insert, Space | Toggle selection and move cursor down |
| Shift+F10, ContextMenu | Context menu of the cursor row (or the selection) |
| Shift+Up / Shift+Down | Extend selection |
| Ctrl+A | Select all |
| Numpad + / Numpad − | Select or deselect by pattern |
| Typing letters | Type to filter: narrows the active panel's listing (owner decision 2026-12-21, replacing quick search; 11.6) |
| `*` | Invert selection (owner decision 2026-12-21; the produced character, so it works on any layout; typed, not inverting, in the filter input) |
| `/` | Clear selection (owner decision 2026-12-24, replacing Escape, which keeps the marked items; typed in the filter input) |
| F2, Shift+F6 | Rename |
| F3 | View: the default viewer (viewer plugins, 8.6), in a tab. In a viewer: back to the tab it came from, the viewer stays open |
| Escape | Close the filter, also from the list (11.6). In a viewer: close it, back to the tab it came from |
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

Plugin commands may recommend default keys in their manifest (for example Alt+F5 pack, Alt+F9 unpack for an archive plugin). They are added only when the chord is free; conflicts are listed in the keymap settings and the user can remap them like any other command. Chords are stored in canonical form (modifiers Ctrl, Alt, Shift, Meta in this order, each once), so "free" is a plain string comparison.

**Keyboard shortcuts page** (owner decision 2026-12-20): every binding can be changed, per user, with a UI. Settings lead to a "Keyboard shortcuts" page listing every command of the registry in groups (navigation, selection, files, clipboard, tabs, view, panels, other) with a search by title or chord. Each command shows its chords as keycaps (several allowed), "Add shortcut" (records the next chord, "Press keys…", Escape cancels), a remove button per chord and "Reset" to its defaults; "Reset all" resets every command. A recorded chord bound to another command asks first ("Also used by Copy"): replace (the chord moves) or cancel; the keymap's conflict detection decides. Chords the browser keeps in a normal tab (Ctrl/Cmd+W, T, N and their Shift variants, Ctrl+Tab, F11 and others, kept in `web-core`) are refused with a short explanation. Saving stores only the overrides in the user settings `keymap` (10.2); the defaults stay in code, and the keymap, menu hints and the function-key bar follow the saved keymap at once. The page's model is pure `web-core`.

### 11.5 Target resolution, clipboard and drag to tab

- `TargetResolver` in `web-core`: in the dual layout the target of F5 and F6 is the active tab of the other panel; in the single layout the result is "ask", which opens a folder picker listing open tabs first, then roots and saved tab sets. Never guess a target silently.
- F5 and F6 open a confirmation dialog with the target (editable) and the conflict policy, then build and submit the plan.
- **Clipboard (MiXplorer-style)**: Copy or Cut creates a server-side draft job, so it survives reloads and is visible on other devices. Pending drafts wait with the jobs (owner decision 2026-12-20, MiXplorer style; no separate clipboard bar): each is a card or row "Copy · 3 items" or "Move · Alien.mkv" with the state "Not started", a primary Start icon button (owner decision 2026-12-21, replacing "Paste here": a not-started job's generic primary action, named "Start Copy · 3 items here"; it pastes into the active tab's folder; disabled where it cannot go) and an X that discards it. Each draft also has a chip on the jobs bar (owner decision 2026-12-21; 11.6, 11.7 item 13) with the same Start and X. Ctrl+V pastes the newest draft. Every draft, a copy as well as a cut, is consumed by its first paste or Start: the waiting job itself becomes the running job, with the same id, so its chip changes state in place and no second job appears; whoever wants another copy copies again (owner decision 2026-12-21, replacing repeated pastes of a copy draft). With no draft left, Ctrl+V does nothing. When a draft already exists and the user copies again, offer "New clipboard" or "Add to existing".
- **Copy to / Move to** (owner decision 2026-12-20: removed): Copy or Cut, then Paste (or the draft's Start) in the folder chosen does the same, MiXplorer style. F5 and F6 and the drop dialog stay.
- **Drag to tab**: with a finger (11.7 item 8; owner decision 2026-12-21, replacing the list of tabs shown while dragging and the Copy or move dialog), the drag stays in the list shown: the dragged items follow the finger with the drag image, folder rows and the parent row of that list are drop targets, framed as on the desktop, and the list scrolls when the finger rests near its top or bottom edge. A tab of the tab strip takes a drop on its folder; a finger resting on another tab for about 600 ms switches to it (spring-loaded, with a short haptic tick) and the drag goes on in that tab's list, so a drop can go into a folder there. After a drop on a valid target, a small menu at the drop point offers large buttons "Copy here", "Move here" (Move only where the items may leave their folder) and "Cancel", the last choice highlighted as the default; Cancel, tapping outside or Back cancel; while the menu is going to ask, the drag image is a plain document with the count (neither plus nor minus: it is not known yet whether the items are copied or moved; owner 2026-12-21), and with "Always copy" or "Always move" it shows the plus or the minus; plugin commands with the `actionDialog` placement belong in this menu. The device setting "Drop on touch" (Ask, the default; Always copy; Always move) skips the menu; "Always move" out of a folder that cannot be written asks instead. While items are dragged, horizontal page swipes are off. Breadcrumbs of the path row are not drop targets yet. With the mouse (owner decision 2026-12-20, Total Commander style) a drop starts the job at once, without a dialog: a copy, or a move while Shift is held (releasing Shift switches back during the drag); name conflicts are asked by the job as usual. Drop targets: a folder row of either panel (into that folder), the parent row `..` (into the parent), the other panel's list outside its folder rows (into the folder it shows) and a tab header (into its folder). The drag image sits just right of and below the pointer: a document with a plus (copy) or a red minus (move) and the number of items beside it, or a "not allowed" sign; the target under the pointer is highlighted (a folder row framed and tinted, a panel outlined, a tab marked). A drop where the items already are, onto a dragged folder or into one of its subfolders, into a read-only folder, a move out of a read-only folder and a drop on the roots overview (its root rows included) are refused (no highlight, the "not allowed" image) and do nothing; Escape cancels the drag. A dragged selection is cleared once the job started; a row dragged alone from outside the selection leaves the selection as it was. Target, copy or move, refusals, what a drop does (transfer at once, ask with the preferred choice, nothing; the touch setting), the spring-loaded tab switch (a pure state machine fed with time) and whether a drag scrolls a list at its edges are decided in `web-core` (`targets/drop-verdict.ts`, `targets/drop-outcome.ts`, `targets/spring-load.ts`, `targets/drag-drop.ts`).
- **Upload by dropping files** (owner decision 2026-12-20, desktop): files and whole folders (read recursively) dragged from the computer onto a panel upload into the folder it shows, onto a folder row or the parent row into that folder, onto a tab into the tab's folder, with the same highlight; the drop is one upload job (owner decision 2026-12-21, ADR-0029): the server creates the dropped folder tree (empty folders too), then the files upload into it as with the Upload command (existing names asked before the job starts). A file where a dropped folder goes is reported and nothing is uploaded; files or folders the browser cannot read are skipped and reported; a drop while another upload runs or waits is refused with a notice. Refused (the browser's "not allowed" cursor, no highlight) on the roots overview (its root rows included) and read-only folders such as mounted archives. The phone keeps the Upload button.

### 11.6 Desktop interaction

- **Header** (owner decision 2026-12-21): one row. At its start the app menu, a button with the app icon, "fdash" and a chevron that opens a popup with Upload and Settings and, at its bottom, About (author, source link, core and desktop versions; owner decision, decisions-log 2026-12-21) (room for later app-wide entries; the commands are web-core data, the command menu `app`); after it the left panel's tabs, above the left panel. The right panel's tabs start at the right panel's left edge, also when the splitter moves (owner decision 2026-12-24, replacing the equal offsets). Opening a tab that no longer fits scrolls the strip to its end, so the New tab button shows too. The panels start with their path rows. The header shows no messages. When the installed app runs with the Window Controls Overlay the header is the window's title bar, next to the OS window buttons, which fdash never draws itself (11.9, ADR-0028).
- Two panels, each with a tab strip (tabs of the same name in one strip show the start and the end of their path with the folders between left out, "/media/…/audio" and "/work/…/audio", keeping folders before the name until they differ; the accessible name is the whole path; owner decision, decisions-log 2026-12-21), an editable path bar with breadcrumbs that read like the path (`/` for the roots overview, then the root and each folder separated by `/`; copying all of them gives the exact text form, which the edit field opens; a roots-overview tab shows the drive icon, named "Roots"; the edit field shows the text form, `/` on the roots overview; a row longer than its space scrolls sideways by finger, mouse drag or wheel; the row keeps a trail (owner decision 2026-12-20): going up to a folder on it keeps the deeper folders' crumbs, muted, until a folder off the trail opens, and the folder shown is the one strong crumb), a details list (name, extension, size, modified, plugin columns) and a status line (selection count and size, free space).
- Function-key bar at the bottom. **Status lines and messages** (owner decision 2026-12-21): from the bottom, the function-key bar, then the two panels' status lines side by side, then the jobs row (below), then the panels' lists. The left status line holds its count; the right one holds its count ("8 items") and at its end "All jobs" (a list icon) with one count of what is pending and one of the failed jobs in the danger colour, named e.g. "All jobs (1 running, 1 failed)", always there whatever the history. The app's current message (an icon and the text, cut with an ellipsis; an error in the danger colour, with its X at the end) is a band that starts at the left edge of the left status line and runs across the divider up to "All jobs", never covering it (owner decision 2026-12-21); while it shows it draws the status line's surface over that whole band, even where the text is shorter, so it covers both counts and the divider and no texts overlap; without a message each line shows its count as before. The header shows no messages any more. An info message shows for 5 seconds (`STATUS_INFO_MS`), then the counts show again; an error stays until the user acts: a click on it opens the jobs panel with the details and dismisses it, and a small X dismisses it; a newer message replaces the older one; an explicit reload of the listing (the key, the action bar, a menu or pull to refresh) posts an info when it loaded, "Reloaded /work/dst" or "Roots reloaded", automatic reloads post nothing (owner decision, decisions-log 2026-12-21); while nothing was posted, standing messages show (reconnecting, settings that could not load, invalid keys). The messages are data from `web-core` (`status/status-messages.ts`, time injected, commands `status.openMessage` and `status.dismissMessage`), drawn by ui-kit `StatusLine`, `StatusBand` and `JobsButton`. **Jobs row** (owner decisions 2026-12-21, superseding the corner indicator of 2026-12-20, the header's jobs button of the morning of 2026-12-21 and the jobs bar with its own All jobs of the same day): while the jobs list holds anything not finished (a job not started yet such as a clipboard draft, queued, running, waiting for an answer, failed or interrupted until removed), one row spanning both panels sits above the status lines; with nothing pending it is not there. It shows a chip per job, newest on the left, as many as fit; finished jobs never show on it, except that a job which ends well (done or cancelled) while the app watches keeps its chip for 3 seconds in its final state (a done job filled and checked, a cancelled one muted), then leaves (owner decision 2026-12-21). A chip shows the job's short label truncated with an ellipsis ("Copy · 3 items", "Slow demo task") and is named by its long label (`Copy "a.txt" to /work/dst`), no details: a not-started job has Start (a play glyph) at its start and is tinted, a failed one Retry (an interrupted job is resumed; a failed plan job runs its plan again as a new job, 5.4; owner decision, decisions-log 2026-12-21; Retry is a feature module, ADR-0031) and a danger tint and outline, a queued one an hourglass (no button), a running one nothing there but its background fills from the left with its progress (its name says the percentage); a plain X at the end discards, cancels or removes the job. Glyphs sit close to the chip's edge and the label follows right after them, but each glyph's target reaches from the chip's edge about 40 px inwards on touch (28 px with a mouse), the chip's full height, over the label's ends, and never outside the chip; the label between opens the jobs panel at that job. The jobs panel rises at the right from the top edge of the jobs row, or of the status lines while the row is hidden, so it never covers a status line (never a centred dialog), with progress, cancel and pending questions, and can be pinned open; "All jobs" or Alt+J toggle it, always. When a job ends with an outcome that needs the user, a small card appears in the corner above the row (owner decisions 2026-12-21: no cards for drafts or running jobs, which the row shows, and none for Done or Cancelled, which the lingering chip shows): a failure (with Retry) and a plugin task's report or plan, each staying until dismissed; more than three cards collapse into "+N more", which opens the panel. The jobs list (the panel, also on a phone) draws each job as a row that looks like its chip (the same short label, progress fill, glyphs and state colours) with its details (the long label where it says more, state, error, item, counts, and when it ran after the state, "Done · 16:42": a finished job when it ended, a running one when it started, a waiting or queued one when it was created; owner decision, decisions-log 2026-12-21; the job times module, ADR-0031) on a second smaller line, the pending jobs first and then the finished ones, each newest first, and offers "Clear finished", which removes the done and cancelled jobs from the history on the server (failed jobs stay for Retry; disabled when there is nothing to clear). Conflict questions keep their dialogs. The chips and the counts are data from `web-core` (`jobs/jobs-bar.ts`), drawn by ui-kit `JobsBar` and `JobTile` (shared by the chips and the list's rows); which cards show and how many fit, and how long a chip lingers, is decided in `web-core` (`jobs/job-cards.ts`, `jobs/job-linger.ts`, time injected).
- Bookmark hotlist (Total Commander's directory hotlist, owner decision 2026-12-20): a bookmark icon (owner decision, decisions-log 2026-12-21, replacing the star) at the end of every path row, filled while the tab's folder is bookmarked (named "Bookmarks"), opens a popup at the icon: the bookmarks (each opens in that panel's active tab), a separator, "Add current folder" or "Remove current folder", and "Manage bookmarks…" (the bookmarks dialog; on a phone the "Bookmarks" page of 11.7 item 2). Ctrl+D opens the active panel's hotlist. The header has no Bookmarks or Jobs button. The items are data from `web-core` (`user-data/hotlist.ts`); groups of bookmarks come later.
- Mouse (owner decision 2026-12-20, Total Commander style; fine pointer, touch unchanged), decided by a pure pointer policy in `web-core` (`listing/pointer-policy.ts`): a left click moves the cursor only; Ctrl+click toggles the mark; Shift+click marks the range from the cursor, as in Windows Explorer; double-click opens. A right click toggles the mark of the row under the pointer and moves the cursor there; the right button held and dragged over rows paints marks (the first row's state decides mark or unmark for the whole drag); the right button held about 500 ms without moving opens the context menu at the pointer for that row (the row gets the cursor; on the selection when the row is marked, else on the row alone); Ctrl+right press opens the context menu at once at the pointer without changing any marks (the same scope: the selection, or the row under the pointer when it is not marked; owner decision 2026-12-21). Shift+F10 and the ContextMenu key open the context menu at the cursor row. A middle click on a folder row opens it in a new background tab of the same panel; a middle click on a tab closes it (the last tab of a panel and locked tabs stay). The browser's own context menu never opens in file lists, tab strips and the path row (text fields keep it); a right click on the path row opens the path menu at the pointer (Copy path, owner decision 2026-12-20). Drag and drop with the left button works on folder rows, the parent row, the other panel and tab headers (11.5).
- Parent row (owner decision 2026-12-20, inspired by Total Commander's `[..]`, not its look): every folder listing starts with a row `..` (accessible name "Parent folder"), a root's own listing too (its parent is the roots overview) and a mounted archive's root (its parent is the folder holding the archive); the roots overview has none. It is first whatever the sort, never counted in the status line's items or sizes, never hidden and never filtered out by type to filter. It shows an up-arrow icon, empty extension, size and date columns, and "Parent folder" as a phone row's second line. Opening it (Enter, double-click, a tap, a tap on its icon) runs Parent directory (the cursor lands on the folder left). It can hold the cursor (Home goes to it, End to the last entry) but never a mark: Insert, Space, Shift ranges, Ctrl+click, right-click marking and painting, Select all, Invert and a long-press skip it; with the cursor on it and nothing marked, entry actions (copy, cut, rename, delete, download, Properties, F5, F6) have no target. A folder opens with the cursor on its first entry (on `..` only when the folder is empty). It cannot be dragged. It is a pure `web-core` row (`kind: "parent"`).
- **Type to filter** (owner decision 2026-12-21, replacing quick search): typing printable characters (no Ctrl or Alt) in a file list filters the active panel's listing. An input appears at the bottom of the panel, above its status line, and takes the focus, so the query can be edited; Escape (also from the list) or its X clear and close it and the focus returns to the list. Its keys act on the cursor in the list (owner decision 2026-12-24): Enter opens the row under it, Up and Down move it by one row and go to the list; on coarse input Enter only goes to the list. Typing with the cursor on the parent row moves it to the first match, and Enter does nothing while it is there. Matching ignores case and diacritics; a query without spaces matches any part of a name ("old" finds "FoLdEr"); a query with spaces is a list of terms, each matching the start of a word of the name, in order, words may be skipped ("m f" finds "MyFolder", "my-folder", "my folder" and "my_folder"); a word starts after any character that is not a letter or digit, at a lower-to-upper case change (and before the last capital of a run followed by a small letter, "XMLHttp"), and where letters and digits meet. The parent row always stays. Each tab has its own filter, which ends when the tab shows another folder and does not survive a reload. Items the filter hides are unmarked and stay unmarked when it is cleared; marked items it shows stay marked; Select all and Invert act on the rows shown; the cursor stays on its row while it is shown, else it goes to the first row. The status line shows "12 of 340 items". The client filters the listing it holds; while a large folder's listing has not fully arrived it asks the core, which filters before paging (`GET /fs/list?filter=`, API 2.3.0) with the same rule. Type to filter is a feature module that can be switched off or removed (AGENTS.md "Features are modules").
- The cursor row is drawn like Total Commander's (owner decision 2026-12-20): a pale accent fill with a thin accent outline in the active panel, a dashed outline without a fill in the other one; selected rows keep their selection text colour on the fill. When the cursor's row goes away from the folder shown, the cursor goes to the nearest row below still there, else above (owner decision, decisions-log 2026-12-21).
- **Thumbnails** (ADR-0034, phase 1 before the 0.9 release): in both layouts the list shows a file's rendition in place of its type icon when a rendition plugin covers the file. The list asks for the placeholders and rendition state of the rows in view in one batch request, decodes a ThumbHash at once into a tiny blurred image and swaps in the rendition when it has loaded; the client picks the smallest size bucket at least as large as its display size times the device pixel ratio. Without a rendition plugin, or for a file it does not cover, the type icon stays. One device setting, "Thumbnails in the list": on (default) or off; icon size and other arrangements (list, grid) are later settings.
- Device setting "Mouse selection": "Total Commander" (default) or "Standard" (a click selects the row alone, Ctrl and Shift extend; a right click selects an unmarked row alone and opens the context menu at once).
- Device setting "Right button" (owner decision 2026-12-21), next to "Mouse selection" and used by the Total Commander mode only (disabled in Standard): "Marks, Ctrl opens the menu" (default, as described above) or "Opens the menu, Ctrl marks" (a plain right press opens the context menu at once; Ctrl+right press marks as the plain right press does by default, painting across rows, holding for the menu, no drag and drop). The left button is the same in both.
- Menus opened with the mouse or the keyboard are popups at the pointer or at the element they belong to, never centred dialogs; on coarse input they stay bottom sheets. Their items (file context menu, tab menu: close, close others, close all tabs keeping one tab per panel, copy tab to other panel, duplicate, lock, set as home, save tab set, bookmark) are data from `web-core` with the keymap's shortcut hints. The file context menu and More list the core's commands first, then a separator, then the plugins' entries sorted by title; plugin commands of a category with two or more visible commands are grouped in a submenu (owner decision 2026-12-21, 8.6): with a mouse or the keyboard a flyout beside the item (hovering it, Right Arrow or Enter opens it, Left Arrow closes it, kept inside the window); on coarse input a tap drills the sheet into the category's commands under a "‹ <Category>" back row, and Back returns to the parent level before it closes the sheet. Shortcut hints stay on the commands.
- A splitter between the two panels (owner decision 2026-12-20): a 1 px line with an 8 px grab zone, accent colour on hover and while dragging, a tip with the ratio ("60 : 40") while dragging, double-click back to exactly 50 : 50, a minimum panel width, keyboard focusable (`role="separator"`: Left and Right by 5 %, Home and End to the limits, Enter to 50 : 50). The ratio is stored per device.

### 11.7 Mobile interaction (MiXplorer-inspired)

These behaviours are acceptance criteria for M4. All thresholds are constants in `web-core/gestures` and covered by Playwright touch tests.

1. **Tabs are horizontally paged views** across the full width of the list area, implemented with CSS scroll-snap (`scroll-snap-type: x mandatory`). Only the active tab and its direct neighbours are rendered. The header is one row (owner decision 2026-12-21): the app menu (the app icon and a chevron; Upload and Settings in a bottom sheet) and then the tab strip, which scrolls sideways when the tabs do not fit; touch targets come from `--fd-hit-area`.
2. **Swiping past the last tab creates a new tab**: a phantom "+ New tab" page follows the last tab; when it snaps into view, a new tab is created there (starting location per setting: home root or a copy of the current folder). Swiping to the right on the first tab opens the "Bookmarks" drawer (owner decision 2026-12-22, replacing the phantom "Bookmarks" page before the first tab): roots, bookmarks, each with a drag handle on the left to reorder it by mouse, pen, finger or keyboard and a Remove button (owner decision, decisions-log 2026-12-22, replacing Move up and Move down), saved tab sets. The drawer slides in from the left over the tab, about 85 % of the screen wide, and covers everything below the header (the path row, the list, the jobs row, the status line and the action bar); the rest of the tab shows under a scrim, and the tab under it is out of reach while it is open. A swipe to the right that starts within 20 px of the left screen edge opens it from any tab (owner decision 2026-12-21); a swipe starting further in turns to the previous tab. It follows the finger and opens or springs back by distance and speed like a page swipe. "Manage bookmarks…" of the bookmark icon (and `places.show` from anywhere) opens the same drawer on a phone instead of a dialog. A swipe to the left on it, a tap on the scrim, Back, Escape, choosing a root, bookmark or tab set (opened in the tab under it) and tapping a tab in the header (which shows that tab) close it; the tab under it keeps its scroll position and cursor.
3. **Direction lock**: after about 10 px of movement the gesture is classified; if it is more vertical than horizontal (angle above 30° from horizontal), only vertical scrolling happens until the finger is lifted.
4. **Edge exclusion**: gestures that start within 20 px of the right screen edge are left to the operating system (system back gesture). The 20 px at the left edge are the app's (owner decision 2026-12-21): a horizontal swipe to the right from there opens the "Bookmarks" drawer (item 2); taps, long-presses and vertical scrolling starting there work as anywhere else. Where the system's gesture navigation takes the left edge first, the browser never sees the touch.
5. **Selection** (owner decision 2026-12-20, after MiXplorer): a tap on an item's type icon toggles its selection, always, also with nothing selected (it enters selection mode); a tap on the rest of the row opens the item, also while items are selected (opening a folder ends the old folder's selection; a file opens as Enter does, 11.4: its default viewer, else "Open with…", never a silent download; owner decision, decisions-log 2026-12-22); long-press (about 450 ms) selects the item; long-press on another item selects the whole range in between; long-press on a selected item starts the drag (item 8).
6. While in selection mode, and while items are dragged (item 8), horizontal tab swiping is disabled.
7. **Bottom action bar** of icon buttons, each named by its command and with a tooltip on hover or long-press (owner decision 2026-12-20). In selection mode it starts with Done and the selected count over the total size (folders count but add no size; it opens the selection menu: Select all, Invert selection). **The bar is one user-ordered list per mode** (owner decision 2026-12-20): the first commands of the list that fit the bar's width are its icons, More (always there) lists the rest in list order, so nothing appears twice; commands that cannot run now stay in place, disabled; Paste is in the list only while a clipboard draft exists. The bar measures how many buttons fit (`--fd-hit-area` slots). Defaults (owner decision 2026-12-20): outside selection mode Paste, New folder, Select all, Sort (it opens the sort menu), Filter (owner decision 2026-12-21: opens the type-to-filter input of 11.6 with the soft keyboard, its X closes it; a stored order gets it at its end), Refresh, then Copy, Cut, Rename, Delete, Download, Upload, Invert selection, Properties and last Show hidden files, so it is in More unless the user moves it; users who stored their own order keep it; in selection mode Delete, Copy, Cut, Rename, Properties, then Paste, Download, New folder, Upload. Navigation, tabs, bookmarks, the path and jobs have their own places and are not in the lists. The lists are stored per user (user settings `actionBar`); Settings > "Action bar" reorders them by a drag handle, like the bookmarks (owner decision, decisions-log 2026-12-22, replacing Move up and Move down), marks which items show as icons on this screen and which go to More, and resets them to the defaults. The page also offers, under each list, the plugin commands placed `contextMenu` or `toolbar`; the user adds them one by one, an added command lands at the end of the list and is moved and removed like any row, and on the bar it is hidden, not disabled, where its `when` clause does not hold or its plugin is disabled; "Reset to defaults" removes them (owner decision, decisions-log 2026-12-21).
8. **Drag selection to a folder or a tab** (owner decision 2026-12-21): long-press an already selected item and drag; the drag stays in the list shown, its folder rows and a tab of the strip are drop targets, a tab held about 600 ms opens, and a drop opens the drop menu from 11.5 at the drop point. Implemented with dnd-kit pointer and touch sensors.
9. **Long-press on a tab header** opens the tab menu (close, close others, duplicate, lock, set as home, save tab set). Long-press on the path bar offers edit path and copy path.
10. **Pull down** at the top of the list refreshes it. A round arrow in a small raised circle slides down with the finger and turns with the pull; at the threshold it stops turning and takes the accent colour (releasing refreshes); released there it spins until the listing arrives. Its state is announced to screen readers, never shown as text.
11. Touch targets are at least 44 px, except the path row's controls, which are 36 px tall (the row's height) and at least 44 px wide (owner decision 2026-12-20: the row is mostly read), and the status line's buttons (jobs, a message's action, its X), which keep the line low with targets of at least 24 × 24 px inside the line that never overlap (WCAG 2.5.8; owner decision 2026-12-23); list rows use the compact view (type icon, name, date and size on a second line, a folder's item count on the right), 36 px tall by default or 44 px with the comfortable density of the device (owner decision 2026-12-20); a row's icon target is the row's height and at least 48 px wide; the list never scrolls horizontally. A row may show a thumbnail in place of its type icon (11.6, ADR-0034).
12. Haptic feedback through `navigator.vibrate` where supported, on entering selection mode and on drop.
13. **Bookmarks and jobs** (owner decision 2026-12-20): the path row's bookmark icon (decisions-log 2026-12-21, replacing the star) next to ⋮ opens the bookmark hotlist of 11.6 as a bottom sheet; the header has no bookmarks icon (the "Bookmarks" drawer of item 2 stays). From the bottom (owner decisions 2026-12-21, superseding the thin progress strip of 2026-12-20, the header's jobs button and the jobs bar with its own All jobs of 2026-12-21): the action bar (Refresh stays there), the low status line (its height unchanged, about 22 px), the jobs row of 11.6 while anything is pending, then the list. The status line shows the count, or the app's current message in its place (an info for 5 seconds, an error until a tap on it opens the jobs panel with the details and dismisses it; the header shows no messages), and at its end a wide "Jobs" button (a list icon, the word and the counts, about 22 px high, with small horizontal padding), always there; its tap area stays inside the button and the line. The row's chips are about 40 px tall so their targets are finger-sized; as many chips fit as the width allows at their narrowest (four on a typical phone, three on a narrow one), the rest are counted by "Jobs" and listed in the jobs panel. "Jobs" or a chip's label opens the jobs panel of 11.6 (a chip's label scrolls it to that job), which lists the drafts at the top with Start and X (owner decisions 2026-12-20 and 2026-12-21). On a phone too it is the non-modal panel (owner decision 2026-12-21, replacing the bottom sheet): it rises from the top of the jobs row, or of the status line while the row is hidden, across the screen's width, at most about 60 % of the screen high, so the status line and "Jobs" stay in view and "Jobs" closes it again; Escape, a tap elsewhere and the back gesture close it too; it has no pin. Its heading row, "Jobs" with "Clear finished" at its end, stays put while only the jobs below scroll, in both layouts. Paste stays on the action bar while a draft exists.

### 11.8 Performance

- Virtualized lists everywhere.
- Target: a 10,000-entry directory lists in under 500 ms on a local disk (server side) and scrolls smoothly on a mid-range phone.
- Sorting and filtering of very large listings may move to a Web Worker if profiling shows a need.

### 11.9 PWA

- Web app manifest and service worker caching the app shell, so fdash can be installed on a phone's home screen.
- Core features must work without the service worker (desktop readiness).
- The service worker never blocks a new version: it serves the app shell network first and falls back to the cache only offline. A client that sees an incompatible API version reloads (section 9, ADR-0015).
- `share_target` in the manifest so files shared from other Android apps can be uploaded into a chosen folder. The share target is a feature module (OQ-9, ADR-0031): the manifest's `share_target` is generated at build time from the module's registry flag, so with the module off fdash is not offered as a share target.
- `display_override: ["window-controls-overlay"]` (owner decision 2026-12-21, ADR-0028): an installed desktop app shows the header as its title bar next to the OS window buttons (the header keeps their insets free, its empty parts drag the window, and an empty square before the OS buttons stays free for that when the tabs fill the header; decisions-log 2026-12-24); `display: standalone` stays the fallback. The Electron app does the same with `titleBarStyle: "hidden"` and `titleBarOverlay`, its colours following the theme.

### 11.10 Accessibility and i18n

- The UI meets WCAG 2.2 level AA (owner decision 2026-12-23), checked by axe-core scans of the main states in both themes on desktop and on a phone (`docs/testing.md`); the findings of the M6 pass and their checks are in `docs/progress/m6-accessibility.md`.
- The file list uses grid or listbox ARIA semantics with a roving tabindex and a visible focus indicator.
- Each tab strip is a WAI-ARIA tab list (audit 2026-12-21): one tab stop, the active tab; Left and Right (Home and End) move focus between the tabs, Enter or Space activates the focused tab, Tab goes on to what follows, except with two panels after Alt+F10 or while a viewer is the active tab, where it switches the panel; the app's tab keys (Alt+comma, Alt+period, Alt+number) work there too.
- All UI strings go through i18next; English is the only locale in v1. Dates and sizes are formatted with `Intl`.

### 11.11 Plugin changes and restart

- No global bar across the application.
- In plugin settings, above the plugin list, a notice "Changes take effect after a restart" with the buttons "Restart now" and "After jobs finish", shown while changes are pending.
- Each affected plugin has a label: "Installs after restart", "Removed after restart", "Updates to <version> after restart".
- While changes are pending or a restart is scheduled, the Settings menu item shows a small dot.
- In "After jobs finish" mode, waiting jobs in the jobs panel show "Waiting for application restart", and the panel offers "Cancel scheduled restart".
- During a restart a short full-screen overlay "Restarting…" is shown; the client reconnects and reloads by itself.

### 11.12 Addresses and browser history (owner decision 2026-12-20)

- **Address = the active panel's active tab folder**, in the `path` query parameter of the app's page: the text form of 5.1, URL-encoded once more with `/`, `:` and `@` left readable (`/?path=/media/Deep/level%201`, a name `50% off #1?` in `/work` is `/?path=/work/50%2525%20off%20%231%3F`, a folder in a mount `/?path=/media/a.zip//acme-zip.zip:/dir`); the roots overview is the bare page `/`. The text form already escapes `%`, `/` and `:` in names, so the round trip is lossless for every name, including bytes that are not UTF-8. A query parameter rather than a URL path (owner decision 2026-12-20): reverse proxies may merge the `//` of a mount in a path (nginx `merge_slashes`), and the page `/` stays the only route the server and the service worker need. Addresses are absolute from `/`: v1 serves the app at the root of its origin, not below a path prefix (M4 review M4-6). Other query parameters (a pending share) are kept beside it.
- **Reload and shared links**: the workspace stored on the device comes back first (10.5, owner decision 2026-12-20), then the folder of the loaded address opens in the active panel's active tab; the bare page `/` names no folder and keeps the restored workspace, `?path=/` opens the roots overview. The core parses the address's text (as for a typed path). A path the core does not find (`NOT_FOUND`) is opened anyway and shows the listing's usual "does not exist" error (owner decision, decisions-log 2026-12-21, replacing the roots overview for missing paths; the web app gets the structured form from `GET /fs/parse`); a file still gives "is not a folder" and, for an address, the roots overview; a folder that is not readable leaves the roots overview with the usual message in the panel, and the address becomes `/`. A typed path or an address that differs from the folder shown starts a new breadcrumb trail; the same folder keeps it.
- **Back and Forward** (browser buttons, mouse back and forward buttons, Android system back) walk one navigation timeline: every folder change of any tab is one entry; Back returns the tab of the newest change to the folder it came from and activates it, Forward redoes it. Switching tabs or panels adds no entry (only the address changes). A replay moves through the tab's own history (`history.back` and `forward`) when that holds the folder, so Alt+Left and Alt+Right stay consistent; Alt+Left and Alt+Right are folder changes like any other and get entries.
- **A change whose tab was closed** (or that an earlier page load made, after a reload) is replayed in the active tab. A locked tab keeps its folder: the replayed folder opens in a new tab of its panel.
- **Back closes first**: in the single layout, Back ends selection mode before it changes folders; in every layout, Back closes an open menu, sheet or dialog first. These are entries of the same timeline, removed again when they end another way, so no stray entry or double step remains.
- Browser APIs (`history`, `location`, `popstate`) live only in `apps/web/src/infrastructure` behind the `NavigationHistory` port (`Platform.history`); the timeline (which entries exist, what Back and Forward do) is a pure model in `web-core/navigation`.

---

## 12. Security

- **No authentication in v1.** fdash has no login, no passwords, no accounts and no sessions. It is meant to run behind a reverse proxy that protects it, typically with **Authelia** forward authentication. fdash does not read any identity headers in v1.
- **Identity is still a first-class concept** so that several users can be added later without restructuring:
  - Every request is resolved to a `UserIdentity` through the `IdentityProvider` port. v1 ships only `SingleUserIdentityProvider`, which always returns the built-in user `owner`.
  - Every user-owned record carries an `ownerId`: jobs (including drafts), tab sets and per-user preferences. Use cases receive the identity explicitly and filter by it, even though in v1 there is only one value.
  - Global data (roots, plugins, plugin settings, plugin key-value data in the `global` scope) has no owner; plugin key-value data in the `user` scope belongs to the calling user.
  - Every use case asks the `AccessPolicy` port whether the identity may `read`, `write`, `control` or `manage` the resource (root, path, job, plugin, settings, system) before acting (A3, ADR-0016). v1 ships `AllowAllAccessPolicy`; a test runs every use case under a deny-all policy, so per-user rights on roots are a new adapter, not a change to use cases.
  - A later `ProxyHeaderIdentityProvider` (Authelia's `Remote-User` header, accepted only from trusted proxy addresses) and per-user permissions are backlog items.
- **Deployment guidance (README)**: fdash must not be reachable without the protecting proxy. Do not publish its port to the host or the internet; attach it only to the internal Docker network used by the reverse proxy.
- **Bind address**: `server.host` defaults to `127.0.0.1`; the Docker image sets `FDASH_HOST=0.0.0.0`. When bound to a non-loopback address, the server logs a prominent warning that fdash has no authentication and must only be reachable through the protecting proxy.
- **CSRF**: the browser sends the proxy's session cookie automatically, so mutating requests must carry a custom header (`X-Fdash: 1`) and pass an `Origin` check (against `FDASH_PUBLIC_URL` if set, otherwise against the request's `Host`); WebSocket upgrades check `Origin` the same way.
- **Path safety**: only configured roots are reachable, in the desktop app also the machine's drives (ADR-0044); every path goes through `VfsPath` (structured, so a name with `/` or `:` can never be read as a separator); the local VFS adapter resolves the real path and verifies that it stays inside the root on every call; the worker re-checks before each step.
- **Read-only roots** are enforced in the domain (plan validation) and in the adapter.
- **Uploads**: configurable size limit; written to a temporary name and renamed on completion.
- **Serving user files**: HTML, SVG and other active content is served as an attachment or with a sandboxing Content-Security-Policy, never as active content in the app origin.
- **App CSP**: `default-src 'self'`; plugin web bundles are served from the same origin under `/api/v1/plugins/`.
- **Processes**: the container runs as a non-root user (PUID and PGID).
- **Secrets**: plugin settings marked `secret` are stored in `/config/plugin-data/<id>/settings.json` (plaintext in v1, documented; the file is created with mode 0600) and never returned to the browser.
- **Dependencies**: `pnpm audit` and cargo-deny run in CI.

---

## 13. Configuration and deployment

- Instance configuration comes from `/config/fdash.toml`, validated against the contracts at startup. A small set of environment variables can override individual keys (convenient in docker-compose). Invalid configuration stops the server with a clear message. Every tunable value in this brief that says "configurable" is a key in this file.

Example with all keys and their defaults:

```toml
version = 1                  # format version of this file (D1); missing means 1

[server]
host = "127.0.0.1"           # the Docker image sets 0.0.0.0
port = 8080
# publicUrl is not set       # used for the Origin check; falls back to the Host header
logLevel = "info"

[[roots]]                    # required, at least one
id = "media"
path = "/data/media"
writable = true

[[roots]]
id = "backup"
path = "/data/backup"
writable = false

[jobs]
maxConcurrent = 4
maxConcurrentPerRoot = 2
fastLaneSlots = 2
retentionDays = 30
draftExpiryHours = 24
cancelGraceSeconds = 5
heartbeatTimeoutSeconds = 15
verifyCrossDeviceMoveWithChecksum = false

[plans]
ttlMinutes = 30
maxPerUser = 50
maxTotalMegabytes = 50
maxWriteFileKilobytes = 1024 # writeFile content limit (STATUS C-5, accepted under owner delegation 2026-12-20)

[uploads]
maxFileMegabytes = 4096

[plugins]
idleShutdownMinutes = 5
callTimeoutSeconds = 5
```

The rendition cache (ADR-0034) adds a key for its size limit (default 1 GiB); its name is chosen when it is built.

| Environment variable | Overrides |
|---|---|
| `FDASH_HOST` | `server.host` |
| `FDASH_PORT` | `server.port` |
| `FDASH_PUBLIC_URL` | `server.publicUrl` |
| `FDASH_LOG_LEVEL` | `server.logLevel` |
| `FDASH_ROOTS` | `roots` (compact form `media=/data/media:rw,backup=/data/backup:ro`) |
| `PUID` / `PGID` | User and group the server runs as (container entrypoint, default `1000`) |

- **Docker image**: multi-stage build (install, build, runtime) on `node:<LTS>-slim`, which stays the base, because Node runs the plugin hosts; the core is compiled in a stage of the build on the same Debian; an entrypoint drops privileges to PUID/PGID (for example with `setpriv`); one exposed port; `HEALTHCHECK` on `/api/v1/health`; volumes `/config` and `/data`.
- Provide an example `docker-compose.yml` in the README with `restart: unless-stopped`. The README explains that installing, upgrading or removing a plugin restarts the server process (exit code 75) and relies on this restart policy; without a restart policy the server stays stopped after such a restart.
- Logs: JSON to stdout. Worker and plugin logs are forwarded over IPC and tagged with `jobId` or `pluginId`.
- **One image** (owner decision, decisions-log 2026-12-21): the core and the web UI ship together in one Docker image, never as a separate web image, on `node:<LTS>-slim` (Alpine considered and rejected again).
- **Releases and versions** (owner decisions, decisions-log 2026-12-21): the core and server (the image with the web UI) have one version line, tags `v*`; the desktop app (Electron) has its own line, tags `desktop-v*`, and names the core version it embeds (About, release notes, artifact file names such as `fdash-desktop-0.1.0-core-0.9.0-linux-x64.AppImage`); a future mobile app gets its own line. Compatibility between the core and any client is the API version (ADR-0015); the web UI has no version of its own. The first release is `v0.9.0` with `desktop-v0.1.0`. The release workflow creates draft releases only; images go to Docker Hub (`damson/fdash`) and GHCR (`ghcr.io/fdash-app/fdash`) only when the owner publishes a release. Electron builds: Linux and Windows (experimental); macOS is out of scope for now; unsigned, marked preview; app id `io.github.fdash-app.fdash`.

---

## 14. Desktop-app readiness (design constraint, not a v1 deliverable)

The web application is the priority. The desktop application is built with **Electron** for its windows. JavaScript plugins run on a Node of their own that the app brings. The core is a child process of the app without an open port (ADR-0041). Record this as ADR-0006 in M0, including the rejected alternatives (Tauri: Node core would run as a separate sidecar; Deno Desktop: experimental, Node compatibility of `fork` IPC and native modules unproven; React Native desktop and Avalonia: second UI or different language).

Owner decisions of 2026-12-21: an Electron spike on Electron 46 (Node 26), its result going into ADR-0006 (STATUS "Queue to the first release"), and a first Electron build released as a preview, `desktop-v0.1.0`, next to the server's `v0.9.0` (decisions-log 2026-12-21, section 13). The rest of this section still applies.

The desktop application uses the same executable, the plugin system, `contracts`, `web-core`, `ui-kit` and most of `apps/web`.

The desktop app shows the machine's drives without configuration (owner decision 2026-12-24, ADR-0044): on Windows a root for every drive letter, on Linux one for the whole tree. `desktop.drives = false` in `fdash.toml` turns it off. A path on a drive that is not there answers `IO_ERROR` with the reason `rootMissing`.

Constraints that must hold from M0:

1. The web UI talks to the core only through the `CoreClient` port. The browser's client uses HTTP and WebSocket, the desktop app's a message port and the `fdash:` scheme.
2. The core's composition and its transports are separate: HTTP and WebSocket for the server, the app's link for the desktop (`fdash-server desktop`).
3. No Docker or Linux assumptions outside adapters and the Docker files: OS paths only in VFS adapters, process control only through `ProcessLauncher`, ownership and permissions only as optional capabilities.
4. The local VFS adapter is written portably: names are joined only inside the adapters, relative to open directories, case sensitivity as a capability. CI tests it on Windows as well.
5. Identity goes through `IdentityProvider` (the desktop app uses a single local user).
6. Native integrations (open with the default application, reveal in the OS file manager, drag files out to the OS, system trash) go through the `Platform` port. The web implementation reports them as unsupported and the UI hides them with `when` clauses.
7. The service worker is optional.
8. Memory stays proportional to activity: worker processes exist only while jobs run, plugin hosts start lazily and stop when idle, and the plugin hosting strategy can be swapped (section 8.4) so a desktop build can use one shared host to save memory.
9. Startup stays light: the core bootstrap does no scanning, no plugin activation and no network calls; migrations run only when the schema version changed. The UI renders the last known workspace immediately and refreshes listings when the core is ready. Measure startup in CI from M6 onwards (time to first listing) so regressions are visible.

### 14.1 Plugins must be deployment-agnostic

The same plugin package must work, without changes or rebuilds, on the Docker server with the web UI and in the future Electron application. Rules:

1. **Only the SDK, never the environment.** Plugins get paths, storage, settings, network access and platform information exclusively through the SDK. They never read environment variables, absolute OS paths, `process.cwd()` or deployment-specific URLs.
2. **Only VfsPath.** Plugins see and return structured `VfsPath` values (text form only for display), never OS paths. This works the same for Docker volumes and for local folders on a desktop machine (including Windows).
3. **No direct I/O built-ins.** Plugin server code must not import `node:fs`, `node:child_process`, `node:net`, `node:http(s)`, `node:worker_threads` or similar. Pure computation built-ins (`node:crypto`, `node:path` for string handling of names, `node:util`) are allowed. The plugin template enforces this with a lint rule, and the Node.js permission model backs it up at runtime (section 8.8).
4. **Pure JavaScript or WebAssembly only.** No native Node addons in plugins: their binary interface differs between Node.js and Electron and between operating systems. A plugin that needs heavy computation uses WebAssembly (for example compression in an archive plugin). Compiled-language plugins are WebAssembly components run by wasmtime, each in a process of its own like a JavaScript plugin; JavaScript is never compiled to WebAssembly (OQ-6). Near-native speed comes later through compute capabilities the core offers natively (hash, compress, decompress, image resize, text search), announced as versioned handshake capabilities (owner decision, decisions-log 2026-12-21).
5. **Process launching is the core's job.** Plugin hosts and plugin task workers are started through `ProcessLauncher`. WebAssembly plugins run in the core's own executable, JavaScript plugins with the Node the core is given: the image's, or the one the desktop app brings. Plugins cannot tell the difference.
6. **Plugin web assets are resolved, never hard-coded.** The web app obtains the URL of a plugin page from `CoreClient.pluginAssetUrl(pluginId, version, file)` and loads it into a sandboxed iframe. On the server this returns `/api/v1/plugins/<id>/<version>/assets/<file>`; in Electron the same path is served by the `fdash:` scheme. Plugin pages never construct URLs to the core; they talk to fdash only through `postMessage`, wrapped by `@fdash-app/plugin-sdk/web` (8.7), so they do not depend on the web app's framework.
7. **Capabilities instead of assumptions.** The SDK exposes `ctx.platform`: `{ host: "server" | "desktop", capabilities: { openWithSystem, revealInOs, ... } }`, and the same values are available in `when` clauses (`host`, `canRevealInOs`, ...). A plugin that wants a desktop-only feature declares it with a `when` clause, so it is hidden on the web instead of failing. (Decided 2026-12-22, OQ-13: `ctx.platform` in the plugin runtime waits for the desktop work; until then `host` and the platform capabilities exist only as `when` clause keys.)
8. **Same permissions everywhere.** Network allowlists, read-only VFS for tasks and plan-only mutations apply identically in both deployments.
9. **Tested host-agnostic.** The SDK contract test suite runs every built-in plugin against a fake host in both `host: "server"` and `host: "desktop"` configurations from M5 onwards. (Until the runtime carries the deployment, OQ-13, these tests prove that built-in plugins answer both deployments alike and that no built-in `when` clause depends on the deployment.)

Work expected later, not now: code signing, auto-update, native menus.

---

## 15. Quality, testing and conventions (hard constraints)

### 15.1 Commands

- `pnpm check`: TypeScript build (`tsc -b`), Biome (format check and lint), ESLint (type-aware rules), dependency-cruiser, Knip, Vitest, cargo fmt, clippy, cargo test, the conformance suite. Must pass before every commit. Keep it fast (target under 2 minutes on a laptop).
- `pnpm test:e2e`: Playwright in Chromium (desktop and Android emulation).
- `pnpm check:module-removal <name>`: proves a feature module can be removed (ADR-0031, 11.1).
- `pnpm dev`: core (rebuilt by cargo) and web dev server together.

### 15.2 Test strategy

| Layer | What and how |
|---|---|
| `fdash-domain` | Pure unit tests; property-based tests (proptest) for `VfsPath` text round trips including nested mounted paths, names with colons, slashes and invalid UTF-8 bytes, canonical escapes, `EntryName` byte round trips, and the job state machine (including non-resumable jobs); plan validation of mounted sources and plugin operation outputs |
| `fdash-application` | Every use case with in-memory adapters (`InMemoryVfs`, `InMemoryJobRepository`, `FakeClock`, `FakeScheduler`); the mount lifetime model with property tests; `RootResolver` with a fake archive provider (nested mounts, idle closing, forced closing) |
| `fdash-adapters` | Integration tests against real temporary directories and a real SQLite file; JSON stores: atomic write survives a simulated crash between write and rename, invalid file stops startup with a clear error, schema version migration; PlanStore: expiry after TTL, eviction by count and by size, owner isolation |
| restart | "Restart now": running jobs end `interrupted` and resume after the restart; "After jobs finish": no new job starts while the restart is scheduled, the server exits with code 75 when running jobs finish; cancelling a scheduled restart lets queued jobs start; `ApplicationLifecycle` is called exactly once |
| jobs | In the crates and in the conformance suite: integration tests spawning real workers: success; crash mid-job (exit code 1); hang that ignores cancel (must be killed within grace period plus 3 s); cancel during a large copy (no partial file left); server restart (job becomes interrupted, then resumes); conflict question and answer; cross-device move semantics where testable |
| contracts | Schema round trips; when-clause parser and evaluator (ADR-0025); every schema converts losslessly to JSON Schema (C2); invalid IPC message leads to worker kill and job failure; path DTO round trips (property test, including names with invalid UTF-8) |
| processes | In the crates and in the conformance suite: `MessageTransport` with real processes: JSON, connect, disconnect and exit events, abort, peer death; 1 GiB through a binary stream in each direction at most 3 times slower than a bare pipe (or under 500 ms) and under 30 s, with a negative control proving base64 in JSON would fail the limit (ADR-0014) |
| access | Every use case under a deny-all `AccessPolicy` refuses or hides everything, and works under allow-all (A3) |
| plugins | Staging a package (unpack, manifest and API range validation, permission confirmation) into the pending area without activating it; applying pending install, upgrade and removal at startup, including a failing change that does not stop the server; enable and disable without restart; SDK contract test for the movie-organizer flow with fakes; SDK contract test with a fake archive plugin that goes through browse, copy out, pack and unpack (8.12); a plugin operation cannot write outside its declared outputs and leaves no partial file after cancel or crash; the iframe protocol (messages validated both ways, app keys forwarded, focus hand-over); all built-in plugins against the current SDK in both `host: "server"` and `host: "desktop"` configurations; host crash and auto-disable; template lint rule rejects forbidden built-ins |
| security | Path traversal (`..`, encoded variants, symlink escape), writes to read-only roots, upload size limit; CSRF header and `Origin` checks; user-owned records always carry `ownerId` and use cases filter by identity (tested with a fake provider returning two different users) |
| web-core | Reducers, target resolution, when-clause context values, keymap conflicts, layout hysteresis, gesture classification |
| end-to-end | Desktop (Chromium): keyboard navigation, selection, F5 copy with progress, cancel, conflict dialog. Mobile emulation (one Android phone profile in Chromium): swipe between tabs, swipe past last tab creates a tab, long-press selection, range selection, drag to tab and action dialog, clipboard paste |

**UI test selectors** (owner decision; details and the `data-testid` registry in `docs/testing.md`). End-to-end and component tests must survive refactoring of components and a change of UI framework, as long as the UI stays a web UI:

1. Elements are found by accessibility role and accessible name (`getByRole`, `getByLabel`), and by `data-testid` only where an element has no meaningful role or name (a panel, a file row, the tab strip, the "+ New tab" page).
2. Forbidden: CSS classes, DOM structure (nesting, child order), XPath, internal component names, and texts that are not the element's accessible name. A lint rule enforces this for Playwright and component tests.
3. `data-testid` values are part of the UI contract: kebab-case by meaning, not appearance (`file-panel-left`, `tab-strip`, `file-row`, `jobs-drawer`, `new-tab-page`), listed with a description in `docs/testing.md`; changing or removing one requires updating `docs/testing.md` in the same commit (a test checks code and registry agree).
4. Tests run with the UI language fixed to English. If more locales are added, tests for them check only that translations exist, not behaviour.
5. All end-to-end selectors and interactions live in a page object layer (`e2e/pages/`: `FilePanel`, `TabStrip`, `JobsDrawer`, `ClipboardDrafts`, `ActionDialog`, ...). Specs use only page objects, never selectors, so a UI change touches only page objects.
6. When an element cannot be found by role, treat it as an accessibility bug and fix the accessibility; do not add a `data-testid` by reflex.

### 15.3 Coding conventions

- TypeScript `strict`, plus `noUncheckedIndexedAccess` and `exactOptionalPropertyTypes`. No `any` (lint error). No non-null assertions outside tests.
- Rust: no `unwrap`, `panic!` or panicking indexing outside tests; `unsafe` only in `fdash-os`.
- Named exports only. One concept per file. A file over about 300 lines is a signal to split.
- Expected failures are `Result` values; exceptions only for bugs.
- Validation against the contracts only at boundaries: transport, IPC, plugin RPC, configuration, reading stored JSON.
- Ports live in `rust/crates/application/src/ports/`. Implementations are named after their technology (`LocalVfs`, `SqliteJobRepository`, `ChildProcessLauncher`).
- Time and ids are always injected (`Clock`, `IdGenerator`) so tests are deterministic.
- Structured logging with `jobId` and `pluginId` fields. Never log file contents or secrets.
- Conventional Commits.
- Licences (owner decision 2026-12-21, ADR-0030): the application, its apps and packages and the built-in plugins are `AGPL-3.0-or-later`; `contracts`, `plugin-sdk` and `templates/plugin` are `Apache-2.0` and never depend on an AGPL package, so plugins may use any licence. Every `package.json` carries its SPDX `license` (checked by a test); contributors sign an individual CLA (`CLA.md`).
- Styling (owner decisions, decisions-log 2026-12-20): Tailwind CSS and Radix primitives in `ui-kit`, styles as Tailwind classes in the components; the only style file is `packages/ui-kit/src/theme.css` (imports, `@theme` tokens, page base, no class selectors). Colours come in two tiers: a primitive palette (`--fd-palette-*`) used only by `theme.css`, and semantic tokens named by role that components use through utilities of the same name. One place decides the layout: the app shell renders the composition the layout maps to, and no other component branches on the layout to render differently.
- UI tests follow the selector rules of 15.2: role and accessible name first, documented `data-testid` second, through page objects; never CSS classes, DOM structure, XPath or non-accessible texts.

### 15.4 Architecture enforcement

- dependency-cruiser rules mirror section 4.1 exactly.
- `RUST_CRATES` and clippy's `disallowed_methods` keep I/O out of `fdash-domain` and `fdash-application`; Biome blocks browser I/O APIs outside `apps/web/src/infrastructure/`.
- An architecture test (`tooling/architecture/src/ipc-boundary.test.ts`) forbids `process.send`, `process.on("message")` and similar outside the transport adapters: process links go only through `MessageTransport`.
- CI fails on any violation.

### 15.5 Documentation

- `docs/architecture.md` is updated in the same change that alters the architecture.
- ADRs (context, decision, consequences) for significant decisions. Write these in M0: ADR-0001 stack and versions, ADR-0002 process per job, ADR-0003 plugin execution contexts, ADR-0004 VfsPath model, ADR-0005 single database writer, ADR-0006 future desktop shell (Electron) and deployment-agnostic plugins, ADR-0007 job coordination in the application layer. The owner's additions of 2026-12-19 added ADR-0013 (plugin sandbox process) to ADR-0020 (plugin SDK compatibility); the index is `docs/adr/README.md`.
- The plugin authoring guide (`docs/plugins.md`) is written together with the SDK in M5.

---

## 16. Milestones and acceptance criteria

**M0: Foundation**
Monorepo, tooling, `pnpm check`, dependency rules with a failing fixture, `AGENTS.md`, `CLAUDE.md`, initial ADRs, CI (GitHub Actions), empty apps that start, Dockerfile skeleton.
Also in M0 (owner additions of 2026-12-19): structured `VfsPath` with escaped text form and invalid UTF-8 names (A1, A2); `AccessPolicy` with the deny-all test (A3); idempotency keys (B3); `MessageTransport` with binary streams and the throughput test (C1); lossless JSON Schema conversion test (C2); version headers and the WebSocket envelope contracts (C3, C4); listing envelope (C5); versioned stored formats and `fdash.toml` `version` (D1); revisions (D2); plugin handshake, capabilities, caller identity and KV scopes (D3).
Accept when: `pnpm check` is green; the violation fixture makes CI fail; `docker build` succeeds; `GET /api/v1/health` returns OK.

**M1: Domain and read path**
`VfsPath`, `Entry`, roots from configuration, `LocalVfsProvider` (list, stat, read), read use cases, HTTP endpoints, `IdentityProvider` port with `SingleUserIdentityProvider`, CSRF and `Origin` checks, security tests.
Also: listings use the envelope `{ entries, complete, cursor? }`; names with invalid UTF-8 bytes, colons and percent signs list, stat and download correctly; read use cases check `AccessPolicy`.
Accept when: listing a generated 10,000-entry directory takes under 500 ms in the integration test; all traversal tests pass; mutating requests without the CSRF header or with a foreign `Origin` are rejected.

**M2: Desktop UI, read-only**
`web-core` workspace model; dual layout with tabs; keyboard navigation and selection; sorting; quick search (since replaced by type to filter, owner decision 2026-12-21, 11.6); path bar; virtualized list; UI strings through i18next (English); download; personal settings stored in `/config/users/<userId>/settings.json` (keymap, view defaults) with the atomic JSON store.
Also: the UI offers a reload when the server reports a new build; settings changes send their revision and handle `CONFLICT`.
Accept when: Playwright keyboard suite passes in Chromium.

**M3: Background jobs**
Supervisor, worker, IPC protocol, all core operations, plan builder and validator, in-memory `PlanStore` with expiry and caps, SQLite job storage on `node:sqlite`, conflict handling, progress over WebSocket, cancellation escalation, restart recovery, jobs drawer, F5/F6/F7/F8, rename, upload.
Also: workers talk to the supervisor only through `MessageTransport`; plan submission is idempotent by plan id and the web client sends idempotency keys; job JSON columns are versioned formats and unreadable interrupted jobs are `notResumable`; the WebSocket uses `hello`, `welcome`, `resync` and the envelope.
Accept when: the job isolation suite (crash, hang, cancel, restart, conflict) passes 10 times in a row with real processes; closing and reopening the browser shows correct job state.

**M4: Mobile layout and clipboard**
Layout and input policy, single layout tab strip, scroll-snap tab paging, phantom pages, long-press selection, bottom action bar, clipboard drafts (copy, cut, paste, repeat, add), drag to tab and action dialog (desktop and mobile), folder picker, saved tab sets, PWA manifest and share target.
Also: the service worker serves the app shell network first and never blocks a new version.
Accept when: the mobile Playwright suite passes on the emulated Android profile; resizing a desktop window across the breakpoint keeps all tabs and selection.

**M5: Plugins**
Manifest schema, plugin manager, plugin host process (lazy activation, idle shutdown, backoff, auto-disable), plugin tasks as jobs, plan preview, declarative contributions (commands with recommended keys, columns, forms, reports), plugin pages in sandboxed iframes with the `postMessage` SDK, VFS providers with mounted roots (open, nested, idle closing, copy out in workers), plugin operations (`pluginOperation` steps with declared outputs), install, upgrade and uninstall with staging and controlled restart (both modes, cancellable), enable and disable UI, published SDK package and plugin template, plugin authoring guide. Built-in plugins: text viewer, image viewer, checksum (a task that returns a report), the "File types" plugin that replaces the core's extension to icon table (OQ-7) and a zip archive plugin (owner request, STATUS "Owner requests during M5" 2026-12-21). Also decided during M5: the plugin runtime interface in WIT with the generated TypeScript SDK (OQ-6), two-call install (OQ-4), `pluginVersion` on plugin tasks (OQ-5), folder and selection download (ADR-0033), viewer pages reporting the file they show (OQ-12), the share target as a module (OQ-9) and the read-only "File types" overview (OQ-11). Also: plugin sandbox processes for provider and operation code in jobs (ADR-0013); the plugin handshake with capabilities and `user`-scoped KV (ADR-0020); per-method frame RPC validation, `event.source` checks and capability URLs for file content; `outputDone` finalisation of operation outputs; Enter versus "Open as" provider detection; closing a mount when its outermost source changes.
Accept when: a plugin is installed from a package and removed without rebuilding the application, with a controlled restart; disabling and enabling works without a restart; killing a plugin host does not affect the UI or running jobs; the movie-organizer contract test passes; the fake archive plugin contract test passes all four actions (browse, copy out, pack, unpack) without core changes; a viewer page in an iframe receives the theme and a file and forwards Escape to the app.

**M6: Hardening and release**
CSP, upload limits, final Docker image (PUID/PGID, health check), README with a docker-compose example where fdash sits only on an internal network behind a reverse proxy with Authelia forward authentication, performance and accessibility passes.
Also (owner decisions 2026-12-21 and 2026-12-22): renditions phase 1 (ADR-0034: the rendition role, cache, ThumbHash placeholders, list thumbnails, viewer use and a built-in plugin serving a photo's embedded EXIF thumbnail) before the 0.9 release; About at the bottom of the app menu (decisions-log 2026-12-21); the release workflow with draft releases `v0.9.0` and `desktop-v0.1.0` (section 13). The M6 items that do not collide with M5 work (final Docker image, README with the reverse proxy example, startup measurement in CI) were prepared in parallel with M5, an owner exception to the rule that a milestone starts only after the previous one is tagged (decisions-log 2026-12-21).
Accept when: `docker compose up` on a clean machine works end to end following only the README.

**Backlog after v1:** JSON Schema files generated from the contracts into the repository; documentation of every on-disk format with its versions; paginated listings (provider cursors) and the WebSocket replay buffer; movie organizer plugin, archive plugins for further formats (tar, 7z; browse, copy out, pack, unpack on the M5 provider and operation APIs; zip is built in since M5), writing into archives (writable mounts), trash and undo, remote VFS providers, renditions phase 2 (WebAssembly codecs for any size and more formats, then audio cover art, a PDF's first page, a video frame; ADR-0034), the desktop application beyond the `desktop-v0.1.0` preview, identity from proxy headers (Authelia) and multiple users with permissions, host-provided compute capabilities for plugins (decisions-log 2026-12-21), the user's choice between file types of several plugins (OQ-11), `ctx.platform` in the plugin runtime (OQ-13), an "untrusted plugin" install mode that accepts only WebAssembly component plugins, the one real boundary against hostile plugin code (ADR-0003 note, owner 2026-12-22), image conversion as a command of the renditions plugin ("Convert image…": format, size from the original or larger with resampling, quality, through a plugin form, a plan and a job; SVG through its own rasteriser without external references; an output megapixel limit; owner 2026-12-22, decisions-log), live moves of a viewer or page between windows without loading it again, tearing a tab off and attaching it by drag (ADR-0038; needs the Electron spike). Resumable uploads, after v0.9.0 (owner 2026-12-22): an interrupted upload job keeps its partial file and waits for data ("waiting for connection"); the client asks the server how many bytes it holds and sends the rest, which the server appends only when the partial file's length matches that offset and the file is the same (name, size, modification time, job); automatic retry with backoff; a partial file nobody resumes is removed after a set time, and cancelling the job removes it at once. It survives a browser reload: Chromium browsers keep the chosen file handle in IndexedDB and resume by themselves; elsewhere (Safari, iOS) the job offers "Choose the file again to continue" and resumes when the same file is chosen. (Folder download left this list: ADR-0033.)

---

## 17. Deferred decisions

- Exact use of the Node.js permission model for plugin processes.
- Trash design (per-root `.fdash-trash` folder or none).
- Paging of listings for directories with hundreds of thousands of entries (the contract already has `cursor` and `complete`; providers and the UI still return and load everything).
- Encryption at rest for plugin secrets.
- Plugin distribution beyond zip upload (URL install, registry).

---

## 18. Glossary

| Term | Meaning |
|---|---|
| Root | Configured top-level location, usually a mounted volume, or a mounted root |
| Mounted root (mount) | A file opened as a read-only folder by a plugin VFS provider; a path inside it carries `mount { source, providerId }`, text form `<source>//<providerId>:/...` (`/media/a.zip//acme-zip.zip:/dir`) |
| VFS provider (plugin) | Plugin code that presents a file (an archive) as a directory tree |
| VfsPath | `{ rootId, mount?, segments[] }`: configured root, optional mount and name segments; the only path type in the core; text form `/rootId/a/b` for display and URLs only |
| RootKey | Identity of the tree a path lives in (configured root id or canonical mount text); a map key, never parsed |
| MessageTransport | The port for every process link: JSON messages plus raw binary streams |
| Plugin sandbox | Process started by a job worker to run plugin provider or operation code with read access to its plugin directory only |
| Entry | A file, directory, symlink or other item in a listing |
| Operation | One filesystem mutation (mkdir, copy, move, rename, delete, writeFile, editFile, pluginOperation) |
| Plugin operation | Plugin code run as a plan step in a worker; writes only its declared outputs through core streams |
| Plan | Validated list of operations with a conflict policy, executed as a job |
| Job | Background execution of a plan or plugin task in its own worker process |
| Draft | Job waiting for Start with no target yet: a clipboard copy or cut, or a plugin's plan template (ADR-0027) |
| Step | One concrete unit of work inside a job, recorded for progress and resume |
| Supervisor | Server component that schedules, monitors and kills workers |
| Worker | OS process executing one job |
| Plugin host | OS process running one plugin's short calls |
| Plugin task | Long plugin work executed as a job in a worker |
| Contribution | Something a plugin adds declaratively: command, column, setting, VFS provider, operation, viewer page or page in a tab |
| Action | Declarative result of a plugin command (show message, open form, start task, submit plan) |
| Panel / Tab | Workspace model; one panel holds several tabs |
| Layout | Single (one tab strip) or dual (two panels), chosen from available width |
| Target | Destination folder of copy or move, resolved by `TargetResolver` |
