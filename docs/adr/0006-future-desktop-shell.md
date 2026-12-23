# ADR-0006: Future desktop shell (Electron) and deployment-agnostic plugins

- **Status:** Accepted
- **Date:** 2026-12-19

## Context

The web application is the priority. A desktop application is a future vision (brief section 14);
v1 must not block it.

## Decision

A future desktop app uses **Electron**, because it contains a real Node.js runtime: the core,
workers, plugin hosts, `node:sqlite` and `fork` IPC run unchanged. The UI talks to the core only
through the `CoreClient` port, so Electron provides an `IpcCoreClient` instead of `HttpCoreClient`.
The core is created by `createCore()` (`packages/core-api`), independent of the Fastify transport,
so a desktop composition root can reuse it. Plugins depend only on the SDK and never
on the deployment (no env vars, OS paths or `process.cwd()` in plugin code; enforced by lint rules).

## Alternatives considered

- Tauri: the Node core would run as a separate sidecar process.
- Deno Desktop: experimental; Node compatibility of `fork` IPC and native modules unproven.
- React Native desktop, Avalonia: a second UI or a different language.

## Consequences

- `node:sqlite` availability in Electron's Node build must be confirmed when desktop work starts.
- Amendment 2026-12-22 (OQ-3 A, owner decision): the request handling that is not HTTP-specific
  (validation against the contracts, identity resolution, idempotency keys, DTO mapping, response
  validation, error bodies, the event protocol) lives in `packages/core-api` (`createCoreApi`), not
  in `apps/server`. The desktop app therefore needs no local HTTP port: its main process wires the
  core with `createCore` and `createCoreApi` and adds an IPC transport adapter that calls
  `CoreApi.handle(routeName, request, meta)` for JSON routes, `prepare` and `streams` for byte
  routes (bytes over a binary channel, ADR-0014) and opens an `EventSession` per window; the
  renderer's `IpcCoreClient` speaks to that adapter. `docs/architecture.md` "Boundaries and
  conventions" lists what such an adapter provides.
- Docker and Linux assumptions stay in adapters and Docker files only.

## Electron spike result (2026-12-23)

Spike on Electron 46.0.0-beta.7 (Node 26.15.1, Chromium 160) on Linux under Xvfb (X11, no window
manager), 3 CPUs; probes, numbers and screenshots in `spikes/electron/` (README and `results/`).
Status stays Accepted: the spike confirms the decision and fills in its open points.

**Runtime.** `node:sqlite` is in Electron's Node (SQLite 3.54.1), so the first consequence above
is settled. `child_process.fork` from Electron (main process or a `utilityProcess`) starts Node
children with `ELECTRON_RUN_AS_NODE=1`, also when fdash replaces the environment; the permission
model (`--permission --allow-fs-read=...`) is enforced in them, fdash's extra binary pipes
(fd 4 and 5) and own process groups work. `ForkProcessLauncher` therefore runs unchanged, which
answers brief 14.1 item 5 and the open item in brief section 16: workers and plugin hosts are
forked in Node mode, not utility processes (their `stdio` offers only stdout and stderr, so
no extra binary pipes, and the permission flags in them were not tested). Consequence: the `RunAsNode` fuse must stay enabled in packaged builds.

**Where the core runs (recommendation).** In its own process, an Electron `utilityProcess`
running the server's composition root without Fastify; not in the main process. Reasons: the main
process routes input, window management and IPC for every window, and the core does synchronous
work (`node:sqlite`, startup); a crash or memory blow-up of the core must not close the windows
(ADR-0003, principle 3). Measured cost of the separate process: about 20 MB PSS, no startup
difference beyond the noise (median first listing 2082 ms as a child against 2152 ms in the main
process). A utility process can hand a `MessagePort` straight to each window, so the main process
is not a hop on every call.

**Transport (recommendation).** IPC, as the amendment above says, not Fastify on localhost. HTTP
on localhost works with the web build unchanged (the spike loaded it that way), but it opens an
unauthenticated port to every local process and user (fdash has no login), and plugin pages in
the same session could reach the API. Measured for one 10,000-entry listing (1.78 MB of JSON):
the JSON text over IPC and parsed in the renderer took 6.7 to 8.5 ms, the parsed object as a
structured clone 38 to 63 ms, the same text as a static file over HTTP 2 to 29 ms; so the IPC
adapter carries JSON text, never large object graphs. Everything that must be a URL (plugin page
files, capability URLs, renditions, downloads, `CoreClient.pluginAssetUrl` and friends) uses a
privileged `fdash:` scheme (`protocol.handle`, standard, secure, fetch, CORS, stream): checked that
the plugin page CSP still sandboxes the page (opaque origin), `script-src 'self'` loads, CORS and
`Range` (206) work and a 64 MiB body streams through in 110 ms without being held in memory. The
web app's service worker must stay off in the desktop app (the scheme counts as secure).

**Startup and memory.** Five interleaved runs each (load average 4 to 6 from other work): first
listing of 10,000 entries shown in the UI, median 2152 ms (Electron, core in the main process),
2082 ms (core as a child) and 2962 ms (Node server plus a freshly started Chrome 160); PSS of all
processes 360, 383 and 518 MB. A browser the user already runs adds only about one renderer.

**Detached windows (ADR-0038 section 4), on X11.**

- A plugin page (the built text viewer) in a `WebContentsView` moved between `BrowserWindow`s
  four times (by code, and by tear-off and attach drags) without a reload: same document, timers
  and animation frames kept running, one load in total, same renderer process; a move takes 4 to
  21 ms until the page sees its new size.
- The shell must call `webContents.focus()` after a move (focus stays behind) and set the view's
  bounds for the new window; DevTools stay attached.
- Closing a window does not destroy the views in it: the desktop frame keeper closes them, and
  can keep a warm page across windows.
- A page in a view is a top-level document, so its frame protocol posts land on itself; a preload
  forwarding them (verified with the text viewer's `ready`) gives the desktop frame channel with
  the SDK and the page unchanged.
- Tear-off: with pointer capture the tab gets pointer events outside the window and the release
  with its screen point; `screen.getCursorScreenPoint()` agrees; a window created at that point
  got exactly the requested bounds, the live page in it 63 to 97 ms after the release.
- Attach back: the release reaches the dragged window; the main process hit-tests the point
  against the main window's tab strip and moves the view back. The main window gets no pointer
  events during that drag, so its insertion marker is driven by the main process polling the
  cursor.

**Title bar.** `titleBarStyle: "hidden"` with `titleBarOverlay` gives the same Window Controls
Overlay API and `env(titlebar-area-*)` variables as the PWA (Linux: 113 px of drawn buttons at
the right), so the ADR-0028 header works unchanged; `setTitleBarOverlay` (Windows and Linux) can
recolour the buttons with the theme (not exercised).

**Not verifiable here, from the Electron 46 documentation:** on Wayland,
`screen.getCursorScreenPoint()` is not supported and window positions can be neither read
(`getBounds()` reports x and y 0) nor set, so a torn-off window goes where the compositor puts it
and attaching relies on the menu and key, as ADR-0038 expected; Windows and macOS support both
APIs; on macOS the window buttons sit at the left, which the header's use of
`env(titlebar-area-x)` is expected to cover. Also unverified: behaviour under a real window manager (placement, focus stealing),
monitors with different scale factors, the Chromium sandbox (the spike ran `--no-sandbox`; Linux
distributions that restrict unprivileged user namespaces need the SUID helper or an AppArmor
profile), and capability URLs and plugin hosts inside Electron.

**Packaging outlook.** Electron 46 for Linux x64 is 298 MB unpacked (about 99 MB with xz), fdash's
runtime files about 30 MB: an AppImage of about 110 to 130 MB, Windows and macOS installers of the
same order (estimate; nothing was built). electron-builder fits the release plan (one
configuration for AppImage and deb, NSIS and dmg, unsigned, `artifactName` for the agreed file
names); the forked entry points, plugins and their dependencies must stay outside the asar archive
(`asarUnpack` or no asar), because the permission model grants real paths. macOS builds need a
macOS runner. Auto-update is not part of `desktop-v0.1.0`.

## Implementation (desktop-v0.1.0, 2026-12-23)

Built as recommended above; details in docs/architecture.md "Desktop app". Status stays Accepted.

- Electron 46.0.0-beta.7, still the newest 46.x on npm on 2026-12-23.
- The core runs in a `utilityProcess` with the server's composition (`startCore`, extracted from
  `apps/server/src/main.ts` into `apps/server/src/composition/`), without Fastify; workers and
  plugin hosts are forked from it by the unchanged `ForkProcessLauncher`.
- Transport: a `MessagePort` per window carrying JSON text (route calls by name to `core-api`, and
  the WebSocket event protocol), and a privileged `fdash:` scheme for everything that is a URL,
  served by a new fetch transport (`apps/server/src/transport/fetch`) that shares the content and
  stream code with the Fastify routes. Bodies cross the scheme in byte frames of 256 KiB with a
  credit window of 4, so a file is never held in memory.
- These links (main process, core process and windows) are Electron message ports behind a small
  `ChannelPort` interface, not `MessageTransport` (ADR-0014): they are not a parent and its forked
  child but ports Electron hands between processes, and the binary data is framed on them. Decided
  2026-12-23 (STATUS C-135, ADR-0014 amendment).
- The window buttons follow the theme through `Platform.followTheme` and `setTitleBarOverlay`;
  About shows the desktop and the core version.
- The roots come from the server's configuration file in the app's data folder; the first start
  writes one with the home folder as root `home`.
- Packaged with electron-builder: app.asar holds only a bootstrap, the app and core are real files
  in `resources/core`. Linux AppImage and deb were built and tested locally; the workflow builds
  macOS (dmg) and Windows (NSIS, experimental), which were not run here.
- Verified on Linux (X11 under Xvfb, `--no-sandbox`): the end-to-end test (start, a 10,000-entry
  listing, a viewer page served through `fdash:`, a copy job in a worker forked from the core
  process) with the repository's build and with the packaged app. Not verified: Windows, macOS,
  Wayland, the Chromium sandbox, a real window manager.
