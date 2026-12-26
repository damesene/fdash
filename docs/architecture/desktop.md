# Desktop app (desktop-v0.1.0, ADR-0006, ADR-0041)

Part of the [architecture overview](../architecture.md).

The Electron app (`apps/desktop`, Electron 46.0.0-beta.7) runs the same core as the server and
loads the same web build; only the transport and the frame around the page differ.

```
Electron main process (apps/desktop/src/main)       window, `fdash:` scheme, single instance lock
  │  CoreLink (stdin, stdout) ─▶ core (fdash-server desktop, a child process)      no HTTP, no port
  │                                └─▶ workers, plugin hosts (as in the server)
  ├─ LinkRelay: a MessagePort per window ──▶ core: JSON route calls and the event protocol
  └─ LinkRelay: protocol.handle("fdash") ──▶ core: stream routes and the web build
renderer (apps/web build, sandboxed, context isolation)
  preload: forwards the window's port, exposes `window.fdashDesktop` (version, window buttons)
```

- **The core process.** `CoreProcess` (`main/core/core-process.ts`) starts the core, restarts it after exit code 75
  (plugin restart) or a crash (at most 3 quick crashes a minute, then an error box), gives every window a new
  channel and writes the core's log. A crash or a memory blow-up of the core cannot close the windows. The app
  imports nothing of the core. A packaged app runs the one in `resources/core`; in development it is
  `rust/target/debug/fdash-server` or the path in `FDASH_DESKTOP_CORE_EXECUTABLE`, which a packaged app ignores.
- **The link.** A framed pipe link (`CoreLink`, [Processes](rust-processes.md)), with an environment of a few named
  variables. Plugins in WebAssembly, all of fdash's own among them, run in processes of the core's executable (ADR-0042),
  plugins in JavaScript on the app's own Node (`pluginNode`: `resources/node` in a packaged app, in development
  `FDASH_NODE` or the Node that runs pnpm), which the app names in the link's `start` message; Electron's executable is no Node in a package
  (fuses off, `electron-builder.config.cjs`). On Linux `LD_LIBRARY_PATH` names the folder of the `libatomic` it needs, and the
  core and its workers hand it on. On Linux the core first closes
  what Electron left open in it (`close_inherited_files`): `spawn` passes on every descriptor without `CLOEXEC`. `LinkRelay` passes the windows' texts and the scheme's requests between Electron and the link; it knows
  neither Electron nor the process, so it can move out of the main process. When the core is gone it closes the windows'
  channels, which fails their pending calls. At most 64 requests of the scheme are open at once
  (`MAX_OPEN_SCHEME_REQUESTS`), more wait: each may hold 1 MiB while its page does not read. Listings in parts have
  64 places of their own, so entering a folder never waits for pictures, media or downloads. A start that another program's hold on a pipe
  prevented (`EBUSY`, Windows) is tried up to 5 times.
- **The core's side.** `run_desktop` (`rust/crates/server/src/desktop/`,
  [ADR-0041](../adr/0041-desktop-app-with-a-native-core.md)) starts the same `start_core` as the server. The app says
  over the link where things are; of the environment's `FDASH_*` variables only the log level counts. It answers
  `ready` or `failed` and ends when the app asks, when the link closes or after a signal, within 10
  seconds. `AppServer` has a `Window` task per window: JSON route calls side by side and the event protocol, through
  the same `CoreApi` as HTTP. A text longer than a message may be goes as a stream. The event connection of a page that lets
  more than 8 MiB wait is closed, as over a WebSocket. A window's text over 32 MiB and 64 KiB is refused, not gathered.
- **Logs.** The core's stdout and stderr are piped (a packaged app on Windows has no console)
  into `<userData>/logs/fdash.log` (`app.setAppLogsPath`), together with the main process's own
  entries and its uncaught errors, one JSON object per line in the shape of the server's
  (`main/logging/`: `RotatingLogFile` rotates at 5 MiB and keeps 3 older files, `DesktopLog` keeps
  the core's JSON lines as they are and wraps other output). Every unexpected exit is logged with
  its exit code (NTSTATUS codes in hexadecimal) and the core's latest error lines; the failure
  dialog shows those lines and the log file's path and offers to open the log folder.
- **Window channel.** The main process creates a `MessageChannelMain` per window, keeps one end
  for `LinkRelay` and gives the other to the page (through the preload, as a
  window message). Messages are JSON text, never structured clones of large objects
  (`DesktopClientMessageSchema`, `DesktopCoreMessageSchema` in `contracts/src/ipc`): a `call`
  carries a route name and its request (params, query, body, revision, idempotency key) to
  the core API's handler of that name and gets the outcome and the versions back; `events.*` carry the
  WebSocket protocol's text messages per connection. Stream routes are refused on the channel.
- **`fdash:` scheme.** A privileged standard, secure scheme with fetch, CORS and streaming. Bodies
  move as binary streams of the link in pieces of at most 256 KiB, each with a credit of its own, so
  neither side buffers a whole file. The core (`scheme.rs`) serves the stream routes of the API (content with
  `Range`, capability content, renditions, plugin assets, downloads, uploads, plugin installs) through the same
  `CoreApi::stream` as HTTP, and the web build with an SPA fallback; JSON routes are not served there. Mutating
  requests need the CSRF header and, when an `Origin` is sent, `fdash://app`. An answer that the page no longer
  wants ends the work behind it at once, also a download's job that has not sent its first bytes. Plugin pages
  keep their CSP sandbox (opaque origin).
- **Web side.** `appEnvironment()` (`apps/web/src/infrastructure/app-environment.ts`) picks the
  desktop adapters when the preload's bridge is present: `createHttpCoreClient` with a
  `PortRouteTransport` (the route calls over the channel) instead of `HttpRouteTransport`, the same
  `BrowserEventStream` over a port socket, `desktopPlatform` (browser services plus
  `desktopVersion` and `followTheme`), and no service worker. URLs (`contentUrl` and friends) stay
  relative, so they resolve to `fdash://app/...`. Components do not know which one runs.
- **Window.** `titleBarStyle: "hidden"` with `titleBarOverlay` (the ADR-0028 header as in the PWA,
  its bottom line just below the overlay);
  `Platform.followTheme` reads the header's colours on the UI root when its theme attribute or the
  OS scheme changes and the main process applies them with `setTitleBarOverlay`. The app menu is
  removed; links to `http(s)` open in the system browser, navigation away from `fdash://app` is
  blocked.
- **Permissions.** `installPermissionPolicy` (`src/main/permissions.ts`) installs request and
  check handlers on the default session that grant only what the app uses
  (`GRANTED_PERMISSIONS` in `permission-policy.ts`: `clipboard-sanitized-write` for copying a
  path, asked by the main frame of `fdash://app/`), deny every other permission, every device
  (HID, serial, USB) and every `<webview>`. Electron would grant them by default.
- **Data.** `userData` is `<appData>/fdash` (or `--fdash-data-dir=<folder>`); the core's state
  folder is `<userData>/core` (the server's state files and SQLite, apart from Chromium's own
  folders, whose `Cache` would clash with fdash's `cache` on case-insensitive file systems). Roots
  come from `<userData>/core/fdash.toml`, the server's configuration file: on first start the core
  writes one with the home folder as root `home`, which the user edits like the server's.
- **Drives (ADR-0044).** After the configured roots come the drives of the machine: on Windows each letter (id `c`,
  label `C:`, the volume's name apart in `volumeName`, which only lists of roots show), on Linux `/` as `filesystem`. `LocalRootRegistry` knows every letter from the start,
  so a stored path stays valid without its drive; only `RootRegistry.list` asks `Drives.present`
  (`SystemDrives`: a thread for each drive, 1 s for all, no second wait for one that was late) which are there. The app lists the roots again when its window gets
  the focus back, so nothing polls. A configured root with the id or the path of a drive stands for it, and
  `desktop.drives = false` switches them off. A folder configured as read-only can still be written through its drive: make
  the drive read-only, or switch the drives off. A job keeps the serial numbers of the disks in its drives
  (`job_disks.rs`), and its worker refuses every call on another one (`LocalVfs::open_root`). Drives are never probed by writing. `no_error_dialogs` keeps Windows
  from asking for a disk when a drive is empty.
- **Packaging.** electron-builder (`apps/desktop/electron-builder.config.cjs`): app.asar holds only
  a bootstrap; the app, the core's executable and the built-in plugins are real files in `resources/core`, the
  runtime bundles of [Build and delivery](../architecture.md#build-and-delivery) (staged by `tooling/desktop/stage-desktop.mjs` with
  `stage-runtime.mjs --desktop`: about 300 plain files, copied the same way on every system;
  `tooling/desktop/package-desktop.mjs` runs the whole build for CI and `package:local`),
  because the permission model grants real paths. `resources/node` holds the official Node for plugins in JavaScript and its
  licence (`stage-node.mjs`, version in `.node-version`). electron-builder keeps Electron's
  `LICENSE.electron.txt` and Chromium's `LICENSES.chromium.html` next to the executable. Release flow in
  docs/releasing.md "Desktop line".
- **Tests.** Unit tests of the link and the relay against a fake core, `rust/crates/server/tests/desktop.rs` with the
  app's own `CoreProcess` and the real executable under plain Node, and an end-to-end test driving Electron
  (`e2e/electron`, `pnpm test:e2e:desktop`, docs/testing.md "Desktop app"). Measurements:
  `tooling/startup/measure-desktop.mjs`, results in docs/progress/m6-performance.md "Desktop".
- **Viewers and plugins in windows of their own** (ADR-0038) work as in a browser: [detached windows](detached-windows.md).
- **Not yet.** Auto-update, signing with a developer identity and the other Electron fuses (M6-28).
