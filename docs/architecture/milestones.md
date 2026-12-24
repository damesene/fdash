# Current state (M6: hardening and release)

Part of the [architecture overview](../architecture.md).

History: what each milestone added when it was made. The names of packages, files and classes are those of the
former Node core ([ADR-0043](../adr/0043-the-core-is-written-in-rust.md)); the overview names the crates of today.

All packages of brief section 4 exist with a public API. Working end to end: configuration, the roots
overview through every layer (web UI, `CoreClient`, HTTP, `ListRoots`, `RootRegistry`), the worker
protocol skeleton, and probes for processes, `node:sqlite` and the permission model. The owner's
additions of 2026-12-19 are in place as contracts, ports and tested core logic: structured paths
(ADR-0004), `MessageTransport` with binary streams (ADR-0014), versions and the event envelope
(ADR-0015), `AccessPolicy` (ADR-0016), idempotency (ADR-0017), versioned stored formats (ADR-0018),
revisions (ADR-0019) and the plugin handshake (ADR-0020).

M1 adds the read path: `LocalVfsProvider` (byte-exact names, real-path containment on every call,
lazy reads that reopen and verify the checked file), case sensitivity probed inside each root,
read use cases (`GetRoot`, `ListDirectory`, `StatEntry`, `ReadContent`) on `RootResolver` with
access checks, HTTP routes for listings, metadata and streamed content (`Range`, `HEAD`, sandbox
CSP), a global CSRF and `Origin` check before routing, and strict query decoding.

M2 adds the read-only desktop UI: two panels with tabs, keyboard-first browsing through the keymap
and commands of `web-core`, a virtualised listbox per panel, breadcrumbs and a typed path, quick
search, downloads, and personal settings stored per user as a versioned JSON file with revisions
(`If-Match`).

M3 adds plans and background jobs: every change is a validated `Plan` run by the `JobCoordinator`
in worker processes, with progress and questions over the WebSocket. M4 adds the mobile layout, the
clipboard, the PWA and addresses in the browser history. M5 adds plugins: the manifest, plugin
hosts and sandboxes, the runtime interface in WIT, tasks, mounted roots and plugin operations,
install with a controlled restart, plugin pages and viewers in sandboxed frames, settings, forms,
columns and WebAssembly plugins (the plugin files beside this one). M6 (hardening and release) adds the
release workflow, renditions phase 1 and the desktop app ([Desktop app](desktop.md)).
