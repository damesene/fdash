# Spike: the fdash desktop shell in Electron

Feasibility check for the desktop app (ADR-0006, STATUS queue item 8) and for detached windows
(ADR-0038 section 4), on Electron 46.0.0-beta.7 (Node 26.15.1, Chromium 160, `node:sqlite` with
SQLite 3.54.1). Throwaway code: not part of the pnpm workspace, not built or tested by
`pnpm check` (Biome still formats and lints it; ESLint and Knip ignore `spikes/**`), like
`spikes/image-codec`. The result and the recommendation are in ADR-0006, "Electron spike result".

## Setup

Linux container, 3 CPUs, 12 GB RAM, no display: everything runs on Xvfb (1920x1080x24, no window
manager). Real pointer input comes from the XTEST extension through the pure JavaScript `x11`
package (no xdotool or libXtst on the machine). Electron runs with `--no-sandbox` (the SUID
`chrome-sandbox` helper is not set up here). Packages are installed in this folder only:

```sh
cd spikes/electron
npm install                      # electron 46.0.0-beta.7 and x11, nothing global
```

The measurements need a built repository (`pnpm build`) and use port 18088.

| Probe                                                        | Question | Run (from `spikes/electron`)                                                     | Result                                  |
| ------------------------------------------------------------ | -------- | -------------------------------------------------------------------------------- | --------------------------------------- |
| `probes/fork-permission.mjs`                                 | 1        | `xvfb-run -a node_modules/.bin/electron --no-sandbox probes/fork-permission.mjs` | stdout                                  |
| `probes/utility-process.mjs`                                 | 1        | `xvfb-run -a node_modules/.bin/electron --no-sandbox probes/utility-process.mjs` | stdout                                  |
| `probes/protocol.mjs`                                        | 1        | `xvfb-run -a node_modules/.bin/electron --no-sandbox probes/protocol.mjs`        | stdout                                  |
| `probes/measure.mjs` (runs `probes/embed.mjs`)               | 1, 2     | `SPIKE_CHROMIUM=<chrome> node probes/measure.mjs 5`                              | `results/startup-memory.json`           |
| `probes/windows-with-viewer.mjs` (runs `probes/windows.mjs`) | 3, 4, 5  | `node probes/windows-with-viewer.mjs`                                            | `results/windows.json`, `results/*.png` |

`probes/measure.mjs` and `probes/windows-with-viewer.mjs` started the Node server and left the repository with it
(ADR-0043); the results they wrote stay.

`probes/windows.mjs` also runs alone with a stand-in page:
`xvfb-run -a -s "-screen 0 1920x1080x24" node_modules/.bin/electron --no-sandbox probes/windows.mjs`.

## Answer in short

- **Feasible.** Every requirement of ADR-0006 and ADR-0038 section 4 that X11 can show works: the
  core runs in Electron's Node unchanged (`node:sqlite` included), its sandboxed children fork
  unchanged, a plugin page in a `WebContentsView` moves between windows without a reload, and a
  tab drag out of the window and back onto the tab strip works with real pointer events.
- **Recommendation:** the core in its own process (an Electron `utilityProcess`), never in the
  main process; workers and plugin hosts forked from it by the unchanged `ForkProcessLauncher`;
  the UI over IPC (no localhost port), JSON text on the channel, and a privileged `fdash:` scheme
  for everything that has to be a URL. Details and reasons in ADR-0006.

## 1. Where the core runs, and the transport

| Check (probe)                                                                   | Result                                                                                                                                                                                                                                                         |
| ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `fork` from the Electron main process, env replaced (`fork-permission.mjs`)     | Electron sets `ELECTRON_RUN_AS_NODE=1` by itself; Node 26.15.1 runs the child                                                                                                                                                                                  |
| Same with `--permission --allow-fs-read=<probe dir>`                            | permission model active: reading `/etc/hostname` fails with `ERR_ACCESS_DENIED`                                                                                                                                                                                |
| fdash's extra binary pipes (fd 4 in, fd 5 out), own process group               | work (echo of fd 4 came back on fd 5)                                                                                                                                                                                                                          |
| The same fork from inside a `utilityProcess` (`utility-process.mjs`)            | works the same; the utility process has `node:sqlite`; report after 182 ms                                                                                                                                                                                     |
| ESM main with top-level `await app.whenReady()`                                 | hangs: `ready` fires only after the entry module finished; use `.then()`                                                                                                                                                                                       |
| Built server imported into the main process, or forked as a child (`embed.mjs`) | both serve the built web UI; the first listing shows in both                                                                                                                                                                                                   |
| Privileged `fdash:` scheme with `protocol.handle` (`protocol.mjs`)              | page CSP `sandbox allow-scripts` holds (origin `"null"`, `localStorage` throws `SecurityError`), `script-src 'self'` loads, CORS from the opaque origin works, `Range` gives 206, a 64 MiB streamed body arrives in 110 ms with the main process at 125 MB RSS |

Transport, one 10,000-entry listing (1.78 MB of JSON), median of 15 in the renderer (`embed.mjs
--transport`, two runs, load average 4 to 6 from other work):

| Path                                                                   | In-process run | Child run |
| ---------------------------------------------------------------------- | -------------- | --------- |
| `GET /api/v1/fs/list` over HTTP (core work included)                   | 114 ms         | 267 ms    |
| The same body as a static file over HTTP (transport and parse only)    | 2.2 ms         | 29 ms     |
| The parsed object over Electron IPC (structured clone, preload bridge) | 38.5 ms        | 63 ms     |
| The JSON text over Electron IPC, parsed in the renderer                | 6.7 ms         | 8.5 ms    |

So an IPC transport is not slower than HTTP if it carries JSON text; a structured-clone object of
that size costs 5 to 8 times more than parsing the text.

## 2. Startup and memory

`measure.mjs`, 5 runs each, interleaved, fresh configuration each run, Xvfb, under the heavy-step
lock but with a load average of 4 to 6 from other agents (so the spread is wide). Start is the
spawn of the Electron process (or of the Node server for the browser build); first listing is a
row of the 10,000-entry folder shown in the UI. Memory is taken 3 s after the listing shows, as
PSS (shared pages split between processes) and RSS summed over every process of the tree.

| Variant                                                              | Health (median) | First listing (median, runs)           | PSS total | RSS total |
| -------------------------------------------------------------------- | --------------- | -------------------------------------- | --------- | --------- |
| Electron, server in the main process                                 | 969 ms          | 2152 ms (1400, 2130, 2387, 2245, 2152) | 360 MB    | 614 MB    |
| Electron, server as a forked child                                   | 1054 ms         | 2082 ms (1909, 2233, 3207, 2082, 1474) | 383 MB    | 705 MB    |
| Browser build: Node server + Playwright's Chrome 160 (fresh profile) | 898 ms          | 2962 ms (3136, 2322, 3096, 2962, 2446) | 518 MB    | 1046 MB   |

- The Electron process reaches `ready` in 150 to 260 ms. In-process and child do not differ beyond
  the noise in startup; the child costs about 20 MB PSS more (one more Node heap).
- PSS per process (child variant, run 3): main 65, server 97, renderer 95, GPU 69, network
  service 23, two zygotes 24 MB. The browser build ran a whole Chrome (three renderers, storage
  service); a browser the user already runs would add only about one renderer (about 60 to 100 MB).
- The first run of each Electron variant also ran the transport comparison before the memory
  reading (587 and 621 MB PSS); the medians are not affected.
- No plugin host or worker was running during the reading (a listing starts none).

## 3. A plugin page in a `WebContentsView` moved between windows

`windows.mjs` with the built text viewer page (`/api/v1/plugins/text-viewer/1.1.0/assets/dist/ui/index.html`)
from the built server (`windows-with-viewer.mjs`), result in `results/windows.json`, screenshots
`results/1-main-window.png` to `results/4-attached-back.png`:

- **No reload.** After moving to a second `BrowserWindow`, back, torn off by a drag and attached
  back by a drag: `performance.timeOrigin`, the stamp set after load and the textarea's text are
  unchanged, a 10 ms counter and `requestAnimationFrame` kept running (counter 606 at the end),
  `did-start-loading` and `did-finish-load` fired once in total, the renderer process id stayed.
- A move (`removeChildView`, `addChildView`, `setBounds`) took 4 to 21 ms until the page saw its
  new size (`resize` event).
- **Focus** does not move with the view: after the move the web contents is not focused and
  `document.hasFocus()` is false until the shell calls `webContents.focus()` (then true).
- **Sizes**: the view keeps its old bounds until the shell sets them for the new window.
- **DevTools** opened (detached) on the view stay open and attached across the move.
- **Closing a window does not destroy a view inside it** (`webContents.isDestroyed()` false after
  the window closed): the desktop keeper must close views itself, and it can keep a warm page
  across windows, as ADR-0038 wants.
- **Frame protocol**: the page is a top-level document in a view, so `window.parent === window`
  and its posts land on itself. A preload (`pages/view-preload.cjs`) sees them in its isolated
  world and forwarded the text viewer's `ready`; the SDK and the page stay unchanged.

## 4. Tear-off and attach back by dragging

Real XTEST pointer input on Xvfb (no window manager):

- **Tear-off**: press on the tab, 30 moves to (1300, 300), far outside the 900 x 600 window,
  release. With pointer capture the tab kept getting `pointermove` events outside the window (11 of
  30) and the `pointerup` with screen point (1300, 300); `screen.getCursorScreenPoint()`, polled
  every 16 ms by the main process during the drag, matched (47 samples, 21 outside). A new window
  created at the drop point got exactly the requested bounds, and the live view was in it 63 to
  97 ms after the release (window creation and its shell page included).
- **Attach back**: press on the detached window's bar, drag over the main window's tab strip,
  release. The release came to the detached window with its screen point, the main process
  hit-tested it against the strip's rectangle (from the main window's renderer, in screen
  coordinates), moved the view back (no reload) and closed the window. The main window itself got
  only one pointer event during that drag, so its insertion marker has to be driven by the main
  process polling the cursor (done in the probe: the strip got its hover update).

## 5. Window-controls-overlay title bar

`titleBarStyle: "hidden"` with `titleBarOverlay: { color, symbolColor, height: 36 }` on Linux:
`navigator.windowControlsOverlay.visible` is true, `getTitlebarAreaRect()` is (0, 0, 787, 36) in
a 900 px window (Electron draws minimise, maximise and close in the remaining 113 px, see
`results/1-main-window.png`), and the CSS `env(titlebar-area-*)` variables resolve, so the header
built for the PWA (ADR-0028) works unchanged; `app-region: drag` and `no-drag` are the same
properties.

## 6. Packaging (estimate, nothing built)

- Electron 46 for Linux x64: 298 MB unpacked (the `electron` binary 243 MB); as a tar 99 MB with
  `xz -6`, 131 MB with `gzip -6`.
- fdash's own runtime files: about 30 MB (Docker image 284 MB minus the 254 MB base image,
  decisions-log 2026-12-21).
- So an AppImage of about 110 to 130 MB and about 330 MB installed; Windows and macOS installers
  of the same order. Not built: electron-builder would download its packaging tools, which this
  spike does not do.

## Not verified here

Wayland, Windows and macOS (no such machines); placement and focus under a real window manager;
several monitors with different scale factors; the Chromium sandbox (`--no-sandbox` here);
packaging and the asar archive with the permission model; capability URLs and plugin hosts
inside Electron (the listing starts neither). What the Electron documentation says about them is
in ADR-0006.
