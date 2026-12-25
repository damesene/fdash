# Desktop app (desktop-v0.1.0, ADR-0006, ADR-0041)

Part of the [architecture overview](../architecture.md).

The Electron app (`apps/desktop`, Electron 46.0.0-beta.7) runs the same core as the server and
loads the same web build; only the transport and the frame around the page differ.

```
Electron main process (apps/desktop/src/main)       window, `fdash:` scheme, single instance lock
  │  spawn ─▶ core process (`fdash-server desktop`), one framed link over its stdin and stdout
  │             └─ workers and plugin hosts, as in the server
  ├─ MessagePort per window ─ LinkRelay ─▶ core: JSON route calls and the event protocol
  └─ protocol.handle("fdash") ─ LinkRelay ─▶ core: stream routes and the web build
renderer (apps/web build, sandboxed, context isolation)
  preload: forwards the window's port, exposes `window.fdashDesktop` (version, window buttons)
```

- **One composition.** `fdash-server desktop` wires the core as the server does and opens no port
  (`rust/crates/server/src/desktop`). The desktop app imports only `contracts` of the workspace and starts the core
  as a process.
- **Core process.** `CoreProcess` (`main/core/core-process.ts`) supervises the core and reaches it only through
  `RunningCore`: it starts it, restarts it after exit code 75 (plugin restart) or a crash (at most 3 quick crashes a
  minute, then an error box), hands every window a new channel and writes its log. A crash or a memory blow-up of the core
  cannot close the windows. `coreExecutable` names the executable: that of the package in a packaged app, in development
  `rust/target/debug/fdash-server` or the path in `FDASH_DESKTOP_CORE_EXECUTABLE`, which a packaged app ignores.
- **Link.** The core is a child process on the framed pipe link (`CoreLink`, `native-core.ts`), with an environment of a few named
  variables. Plugins in WebAssembly, all of fdash's own among them, run in processes of the core's executable (ADR-0042),
  plugins in JavaScript on the app's own Node (`pluginNode`: `resources/node` in a packaged app, in development
  `FDASH_NODE` or the Node that runs pnpm), which the app names in the link's `start` message; Electron's executable is no Node in a package
  (fuses off, `electron-builder.config.cjs`). On Linux `LD_LIBRARY_PATH` names the folder of the `libatomic` it needs, and the
  core and its workers hand it on. On Linux the core first closes
  what Electron left open in it (`close_inherited_files`): `spawn` passes on every descriptor without `CLOEXEC`. `LinkRelay` passes the windows' texts and the scheme's requests between Electron and the link; it knows
  neither Electron nor the process, so it can move out of the main process. When the core is gone it closes the windows'
  channels, which fails their pending calls. At most 64 requests of the scheme are open at once
  (`MAX_OPEN_SCHEME_REQUESTS`), more wait: each may hold 1 MiB while its page does not read. A start that another program's hold on a pipe
  prevented (`EBUSY`, Windows) is tried up to 5 times.
- **Logs.** The core's stderr is piped (a packaged app on Windows has no console)
  into `<userData>/logs/fdash.log` (`app.setAppLogsPath`), together with the main process's own
  entries and its uncaught errors, one JSON object per line in pino's shape like the server's
  (`main/logging/`: `RotatingLogFile` rotates at 5 MiB and keeps 3 older files, `DesktopLog` keeps
  the core's pino lines as they are and wraps other output). Every unexpected exit is logged with
  its exit code (NTSTATUS codes in hexadecimal) and the core's latest error lines; the failure
  dialog shows those lines and the log file's path and offers to open the log folder.
- **Window channel.** The main process creates a `MessageChannelMain` per window and gives one end
  to the page (through the preload, as a window message); `LinkRelay` joins the other one with the link
  to the core, where a text over 64 KiB is a byte stream. Messages are JSON text, never structured clones of large objects
  (`DesktopClientMessageSchema`, `DesktopCoreMessageSchema` in `contracts/src/ipc`): a `call`
  carries a route name and its request (params, query, body, revision, idempotency key) to
  `core-api`'s handler of that name and gets the outcome and the versions back; `events.*` carry the
  WebSocket protocol's text messages per connection. Stream routes are refused on the channel.
- **`fdash:` scheme.** A privileged standard, secure scheme with fetch, CORS and streaming. Each
  request is a message on the link; bodies are byte streams with at most 1 MiB unread in each
  direction, so neither side buffers a whole file. The core (`desktop/scheme.rs`) answers with the stream
  routes of the HTTP API (content with `Range`, capability content, renditions, plugin assets,
  downloads, uploads, plugin installs) with the same headers as over HTTP, and the web build with
  an SPA fallback; JSON routes are not served there. Mutating requests need the CSRF header and,
  when an `Origin` is sent, `fdash://app` (`check_change`, since the URL standard gives custom
  schemes the origin `"null"`). Plugin pages keep their CSP sandbox (opaque origin).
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
  come from `<userData>/core/fdash.yaml`, the server's configuration file: on first start the app
  writes one with the home folder as root `home`, which the user edits like the server's.
- **Drives (ADR-0044).** After the configured roots come the drives of the machine: on Windows each letter (id `c`,
  label `C:` and the volume's name), on Linux `/` as `filesystem`. `LocalRootRegistry` knows every letter from the start,
  so a stored path stays valid without its drive; only `RootRegistry.list` asks `Drives.present`
  (`SystemDrives`: a thread for each drive, 1 s for all, no second wait for one that was late) which are there. The app lists the roots again when its window gets
  the focus back, so nothing polls. A configured root with the id or the path of a drive stands for it, and
  `desktop.drives: false` switches them off. A folder configured as read-only can still be written through its drive: make
  the drive read-only, or switch the drives off. A job keeps the serial numbers of the disks in its drives
  (`job_disks.rs`), and its worker refuses every call on another one (`LocalVfs::open_root`). Drives are never probed by writing. `no_error_dialogs` keeps Windows
  from asking for a disk when a drive is empty.
- **Packaging.** electron-builder (`apps/desktop/electron-builder.config.cjs`): app.asar holds only
  a bootstrap; the app, the core and the built-in plugins are real files in `resources/core`, the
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
- **Not yet.** Detached windows (ADR-0038), auto-update, signing with a developer identity and the other
  Electron fuses (M6-28).
