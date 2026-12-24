# The desktop app on the Rust core (package X)

Design, 2026-12-24, accepted by the coordinating session as a working basis. Done so far: the trial (step 1;
results in sections 4 and 6, its code is not part of the repository), the two ends of the link (step 2), the start
and end of the core (step 3), the windows (step 4), the scheme (step 5),
plugin processes (step 6), the tests of the running app (step 7) and the packages (step 8). Part of [rust-plan.md](rust-plan.md);
today's app is described in [desktop.md](../architecture/desktop.md). Linux and Windows only. What was
not checked is marked **(unverified)**; every such point is listed again in section 11.

The way the windows reach the core differs from two accepted decisions, so it is proposed in
[ADR-0041](../adr/0041-desktop-app-with-a-native-core.md) and waits for the owner.

## 1. In short

- `fdash-server desktop` runs as a child process of the Electron main process. Both talk over the
  framed pipe link that servers, workers and plugin hosts already use. Nothing listens on a port.
- The page notices nothing: the web build, the preload, `DesktopClientMessage`, `DesktopCoreMessage` and the
  `fdash:` scheme stay. Only the far end of the window's port moves from the core into the main process.
- Price: the main process now handles the text of every route call. The trial measured 2.5 to 7 ms of its time
  for a listing of 10,000 entries, on a loaded machine. If a quiet machine shows that this is too slow, the
  same relay moves into a small utility process.
- Electron stays, and with it Node: it draws the windows and runs the plugin hosts. The package gets
  hardly smaller. What Rust can save is memory and start time of the core, and that is measured.

## 2. The options

A native program cannot receive an Electron `MessagePort`. So with any core outside a JavaScript
process, something in JavaScript stands between a window and the core.

| Option                                                     | For                                                                                                                        | Against                                                                                                                                                                                                                                                                                                                   |
| ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **A1. Framed pipe link, relay in the main process**        | No port, no secret, no extra process. The Rust end exists and is tested. Same rules as every other process link (ADR-0014) | The main process is a hop for route calls. A listing of 10,000 entries is about 1.8 MB of JSON text. A new Rust transport (window server, scheme server) and a link class in the app                                                                                                                                      |
| **A2. The same link, relay in a utility process**          | The main process stays out of the route calls, as ADR-0006 wants. Today's `CoreProcess` and ports hardly change            | One more Node process, which takes back part of the saved memory (the Electron spike measured about 20 MB PSS for a separate core process; a bare relay took 22 MB private on Windows and 34 MB PSS on Linux when fresh, section 4). Two things to restart instead of one                                                 |
| **B. HTTP server on 127.0.0.1 with a token**               | Least Rust code: package D's HTTP and WebSocket code and its conformance suite serve as they are                           | A port that every program and every user of the machine can connect to. The token must be handed over secretly and added to each request and WebSocket upgrade, but never for plugin pages in the same session. The page keeps `fdash:`, so requests are cross-origin or go through the main process after all. See below |
| **C. HTTP over a Unix socket or a named pipe with an ACL** | D's HTTP code again, flow control per connection for free, closed to other users                                           | The main process is a hop as in A1. The socket has a name that other programs of the same user can open. D's `serve` takes a TCP listener today. Needs a WebSocket client in the app and code for Windows access lists in `fdash-os`                                                                                      |
| **D. The Rust core as a Node addon in a utility process**  | Ports go straight to the windows, one process fewer                                                                        | A second kind of build besides the one executable, tied to Node's addon interface, with `unsafe` code outside `fdash-os`. The desktop app would no longer run what the server ships. Workers need the executable anyway                                                                                                   |

**Recommended: A1**, with A2 as the prepared fallback. The relay is one class behind an interface
(`CoreLink`, section 4) and moving it changes no message.

Why not B, although it is the cheapest to write:

- A token stops strangers from using the API, but they still reach the HTTP parser. fdash has
  no authentication of its own (AGENTS principle 12); B would add the first one, for one deployment.
- A page loaded from `http://127.0.0.1:<random port>` has a new origin at each start and loses its
  `localStorage`. The page must therefore stay on `fdash://app`, and what B saves in Rust
  comes back in the app as CORS or proxy code. A fixed port can be taken by another program.
- A page cannot set headers on a WebSocket. Electron would have to add the token to the
  session's requests, and it must tell the app's requests from those of plugin pages.
- OQ-3 option B (the desktop app as HTTP on localhost) was already set aside, and ADR-0006 names the reasons.

## 3. Start and end of the core

`apps/desktop/src/main/core/core-process.ts` keeps its rules and its interface (`start`, `connectWindow`, `fetch`,
`stop`); behind it `spawn` replaces `utilityProcess.fork`.

**Start.** `spawn(<resources>/core/fdash-server, ["desktop"], { stdio: ["ignore", "pipe", "pipe", "ipc",
"pipe", "pipe"], windowsHide: true })`, an explicit environment, no shell.

1. The first message on the link is `start`: state folder, app folder, version, the Node executable for
   plugin hosts and the home folder for the first `fdash.yaml`. It is not on the command line, where other
   users could read the paths.
2. The core writes `fdash.yaml` when there is none (as `desktop-config.ts` does), starts, and answers `ready`
   with its version or `failed` with the text for the error box. The limit stays 60 s.
3. Standard output and error go into the app's log as today. The Rust core writes one JSON object
   per line in the same form; the two lines the e2e test looks for stay the same.

The new mode `Desktop` in `rust/crates/server/src/mode.rs` is chosen by the first argument. Without a link
in its environment it ends with an explanation instead of waiting for ever.

**End.** `shutdown`, then up to 10 s, then `kill`, as today. The core removes the link's variables
(`NODE_CHANNEL_FD` and its companions) from what its children get.

**The app dies.** The link closes and the core ends itself and its children, the same way workers do today. On
Windows each child is also in a job object of the core (ADR-0040, 4). The core itself is a child of
Electron, which makes no job object for it, so there the closed link is the only mechanism. A process test
kills the app and looks for leftovers.

**The core dies.** As today: exit code 75 restarts at once, otherwise at most 3 quick crashes a minute, then the error
box with the last lines. New: the ports now end in the main process, so a dead core no longer closes them.
The main process closes them itself, which fails the page's pending calls, and hands each window a new
channel when the new core is ready.

## 4. How windows talk to the core

```
renderer ──MessagePort──▶ main process (CoreLink) ──IPC channel: JSON──▶ fdash-server desktop
         ──fdash: request─▶ protocol.handle ─────────fd 4 and 5: frames─▶   ├─▶ workers (same executable)
                                                                            └─▶ plugin hosts (Electron as Node)
```

`CoreLink` is the app's end of the link: a small class over the framing of
`packages/contracts/src/ipc/framing.ts`. It cannot be the one of `adapters-node`, which the
app must not import.

The messages are zod schemas in `packages/contracts/src/ipc/desktop-link.ts`; the schemas of the window's channel do
not change:

| Direction   | Message                                                            | Meaning                                                                          |
| ----------- | ------------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| app to core | `start` with state, app and home folder, Node, version; `shutdown` | Section 3                                                                        |
| app to core | `window.open`, `window.closed` with `windowId`                     | A page got a new channel, or reloaded, closed or crashed: end its sessions       |
| app to core | `window.message` with `windowId`, `text`                           | A `DesktopClientMessage` as text; the main process does not look into it         |
| app to core | `scheme.request` with `id`, method, URL, headers, `body`           | A request of the `fdash:` scheme; `body` is the id of a byte stream or missing   |
| app to core | `scheme.cancel` with `id`                                          | The page gave the request up before its answer                                   |
| core to app | `ready`, `failed`                                                  | Section 3                                                                        |
| core to app | `window.message` with `windowId`, `text`                           | A `DesktopCoreMessage` as text                                                   |
| core to app | `scheme.head` with `id`, status, headers, `body`                   | The answer; its bytes follow as a stream                                         |
| both        | `window.stream` with `windowId`, `stream`                          | The same as `window.message` for a text over 64 KiB: the UTF-8 bytes of a stream |
| both        | `stream.credit` with `stream`, `bytes`; `stream.cancel`            | Section 5                                                                        |

- The texts of one window arrive in the order of their messages, also when a short one follows a long one that is still
  on its way as a stream. Windows do not wait for each other.
- `window.closed` is needed because the core used to see the port close. Without it event sessions and
  the mounts they hold would stay until the app ends.
- `windowId` is new for every channel, not for every window, so a late message of a reloaded page
  cannot reach its successor. It is set by the main process; a page cannot name another.
- In Rust the window server calls `fdash_core_api` by route name, exactly as D's HTTP code does. Event
  sessions use `CoreApi::open_events` with a sink that writes `window.message`.
- Messages of the event protocol to one window are limited as in D's WebSocket code: a window that
  does not read loses its session and starts again with `resync`, so memory cannot grow without end.

**The cost of the hop.** In the simple form the page's text is a string inside a JSON message, so Node escapes and
parses it once more on the main thread, which also moves the windows. The trial compared three forms:

1. text inside the JSON message;
2. the answer as a byte stream, announced by the message: no escaping, only UTF-8 decoding. In the design only
   texts over 64 KiB go this way (`LINK_TEXT_MAX_LENGTH`; the threshold was not measured);
3. form 1 in a utility process (option A2).

Measured with the packaged Electron version, a release build of a small Rust program on `fdash-os`, and the Node core's
real answer for a folder of 10,000 files (1.51 MB; the listing in m6-performance.md has about 1.8 MB, so expect about a fifth more).
"Direct" is a utility process that answers from memory, in place of today's core. The forms alternated, 25 calls
per batch; run 1 had 16 batches of each, run 2 had 30. **The machine was loaded by other work (Windows
at 83 to 100 %; Linux ran in WSL on the same machine), so only clear differences count.**

CPU time of Electron's main thread per call, median (quartiles) in ms:

| Form       | Windows, run 1   | Windows, run 2   | Linux, run 1     | Linux, run 2     |
| ---------- | ---------------- | ---------------- | ---------------- | ---------------- |
| Direct     | 0                | 0                | 0.4 (0.4 to 0.5) | 0                |
| 1, message | 4.3 (3.1 to 5.0) | 3.8 (3.1 to 4.4) | 7.2 (6.8 to 8.8) | 4.7 (4.4 to 5.2) |
| 2, stream  | 2.5 (2.5 to 3.7) | 2.5 (1.9 to 3.1) | 5.9 (5.0 to 6.8) | 3.5 (3.3 to 3.8) |
| 3, utility | 0                | 0                | 0.8 (0.8 to 0.9) | 0                |

From the call to the parsed answer in the page, median (quartiles) in ms:

| Form       | Windows, run 1      | Windows, run 2      | Linux, run 1        | Linux, run 2       |
| ---------- | ------------------- | ------------------- | ------------------- | ------------------ |
| Direct     | 5.1 (4.7 to 5.9)    | 4.9 (4.6 to 5.3)    | 6.5 (5.8 to 9.3)    | 4.5 (3.8 to 5.2)   |
| 1, message | 12.4 (11.5 to 13.4) | 11.7 (11.2 to 12.5) | 14.7 (13.6 to 17.0) | 10.3 (8.9 to 11.9) |
| 2, stream  | 6.1 (5.8 to 6.8)    | 6.1 (5.7 to 6.6)    | 9.2 (7.8 to 11.8)   | 6.5 (5.8 to 7.1)   |
| 3, utility | 12.4 (11.8 to 13.5) | 12.0 (11.3 to 12.7) | 14.6 (13.3 to 16.9) | 10.5 (9.1 to 12.2) |

Run 1 also watched the event loop with a 1 ms timer, which itself costs the main thread up to 0.8 ms per call on Linux;
run 2 went without it. Windows counts thread time in steps of about 16 ms, so its values are only good as averages over a batch.

What this shows:

- **Form 2 is clearly better than form 1**, on both systems and in both runs: a third to a half less time to the
  page, and a fifth to two fifths less work for the main thread. Form 3 frees the main thread but is as slow as form 1 for the page.
  Form 3 with streams was not measured.
- **The relay process of form 3 is not small:** when fresh 22 MB private memory on Windows and 34 MB PSS on Linux, after
  the runs 43 and 120 MB (garbage not yet collected). That is part of what the Rust core is meant to save.
- **Working choice: A1 with form 2** (coordinating session, 2026-12-24); it becomes final when the measurement is repeated. Form 1 on Linux comes too close to the 8 ms rule. Form 2 stays below it in every median, but its worst
  batch in Linux run 1 took 8.4 ms. The measurement is repeated in a quiet slot. Expected result: A1 with form 2.

The rule for the choice: the simplest form that keeps the main thread busy for less than 8 ms (half a frame at 60 Hz)
per such listing. It serves only to choose between the forms; it is no budget and no test.

## 5. Streams, thumbnails, downloads, uploads

All of them are `fdash:` requests today and stay so. The main process already copies these bytes
from a port to the page, so nothing gets longer here.

- **File content, video, the text viewer:** `Range` requests as before. **Thumbnails** are `<img>` elements
  with a rendition URL; the core answers with today's cache headers. **Plugin pages** and the web build come the
  same way, the latter from `WebApp` in `static_files`.
- **Downloads** are normal downloads of the page; the app has no handler of its own. A folder download is a
  stream from its job (folder-downloads.md). **Uploads** and plugin installs are requests with a body stream.
- The core matches the path with `match_route`, answers stream routes with `CoreApi::stream`, refuses JSON
  routes, and falls back to `index.html`, as `createFetchHandler` does. The guard for changing
  requests is a translation of `app-request-guard.ts` (CSRF header, origin `fdash://app`), not D's
  `OriginGuard`, whose rules are for hosts.

**One slow reader must not stop the others.** The link has one receive buffer of 8 MiB for all streams of a
direction, and stops reading the whole pipe when it is full. That is right between a server and a worker, but
here a paused video or download would stop every thumbnail. So each stream gets a credit window
as large as the ports have today, 1 MiB (4 frames of 256 KiB), then the sender waits for `stream.credit`. Credit counts
bytes, not frames as on the ports, because a pipe hands frames over in pieces. A side that sends more than its credit
breaks the protocol, which ends the link.

Eight stopped streams would still fill the 8 MiB and stop the pipe. On this link the limit over all streams is
therefore switched off, since credit already bounds each one, and the number of open scheme requests is
limited instead: one constant, `MAX_OPEN_SCHEME_REQUESTS`, 64 to begin with, that is at most 64 MiB in the
worst case; more requests wait. In Rust this is `UnreadLimit::PerStream`; every other link keeps `Shared`.

A page that goes away cancels its request; the main process sends `stream.cancel`, and the core drops the
stream and closes the file. A core that dies ends all open responses with an error.

## 6. Who else can reach the core

- **Over the network and from other users: nobody.** No TCP port, no address. A test lists the listening ports
  of the whole process tree while the app runs.
- **Linux:** all ends are anonymous socket pairs, inherited by number. Nothing has a name (checked in `/proc` in the trial). The Rust core marks
  them as not inheritable when it takes them, and starts its children with exactly their own handles.
- **Windows: others cannot get in, but they can make a start fail.** libuv (1.52.1 in this Electron) makes the
  pipes as named pipes. Read in its source (`src/win/pipe.c`) and tried with a program that knew the names:
  - The names can be guessed: `\\.\pipe\uv\<number>-<process id>`, where the number starts at
    18446744073709551615 and goes on with 0, 1, 2 while a name is taken. The access list is the default one: full access for
    the user, administrators and the system, reading for everyone. Remote clients are not refused.
  - What protects them is that each pipe has a single instance, made with `FILE_FLAG_FIRST_PIPE_INSTANCE`, and that libuv
    connects its own client end before the child starts. **A second client** was refused on all five pipes for
    every kind of access, and so was **a second server** (`ERROR_PIPE_BUSY`).
  - **A program that takes the names first** gets nothing: libuv moves on to the next number. 362 of 362 starts worked, and no
    client ever connected to the taken names.
  - **A program that connects between the two steps** gets a pipe that libuv gives up at once: `spawn` fails with
    `EBUSY` and no child starts. A tight loop managed that in 19 of 328 starts, never saw a byte, and
    never got into a running link (19 opened pipes, 19 failed starts).
  - So `CoreProcess` must treat `EBUSY` from `spawn` as a reason to try again, a few times, instead of showing the error box.
    Workers and plugin hosts of the Node core are started through the same libuv code, so this is not new to fdash.
  - Not tried, only concluded from the source: the same attempts by another user of the machine and over the network.
- **Pages:** only the app's own frame gets a port (`isAppFrame`). Plugin pages stay in their sandbox
  with an opaque origin and only reach what the scheme's rules allow, as today.
- **Programs of the same user** can read the user's files and memory without fdash. They are not defended
  against, neither today nor here.

## 7. What Node is still needed for

| Process                                     | Today           | With the Rust core                        |
| ------------------------------------------- | --------------- | ----------------------------------------- |
| Main process, windows                       | Electron        | Electron                                  |
| Core                                        | Electron's Node | `fdash-server desktop`                    |
| Workers                                     | Electron's Node | `fdash-server`, started by the core       |
| Plugin hosts and sandboxes (ADR-0003, 0013) | Electron's Node | Electron's Node, started by the Rust core |

A packaged app carries no second Node. The main process sends `process.execPath`, and the core starts it with
`ELECTRON_RUN_AS_NODE=1`:

- `fork` inside Electron adds that variable by itself; a Rust parent does not. Without it each plugin host
  would open a second copy of the app. The app therefore gives it to the core, and `child_environment` in Rust hands it on
  to every child, because the workers start plugin sandboxes themselves. Other programs ignore it.
- The `RunAsNode` fuse must stay on, as today. Turning it off later (M6-28) would need a real Node in the package.
- In an AppImage `process.execPath` lies in the mounted image, which exists as long as the app runs. The
  core must therefore never outlive the app (section 3).
- The spike verified on Linux that Electron in Node mode keeps the permission model and the pipes 4 and 5. The
  packaged app with the Node core works on Windows (tried by the owner). Hosts and sandboxes started by Rust work from source
  on Windows and Linux (`e2e/electron/desktop-plugins.spec.ts`), and Node mode refuses files and children under the permission
  model on Windows too. A packaged app does the same on both (step 8).

## 8. What is added and removed

**Added:** the desktop mode, window server, scheme server, request guard and first configuration in
`rust/crates/server/src/desktop/`; the link messages in `contracts`; `CoreLink` and the relay in
`apps/desktop/src/main/`.

**While both cores exist** the app chooses at packaging time (a staging option) or by a development
variable. The choice sits in one place, the implementation behind `CoreProcess`. The Node core's code is not touched.

**Removed when the owner chooses Rust:** `apps/desktop/src/core/`, `ByteChannel` and its port frames, the
`core-host` entry and `transport/fetch` of `apps/server`, the app's dependencies on `domain`, `application`,
`core-api` and `server`, and the core and worker bundles in the package. **Kept:** the plugin host bundle, the
generator of WebAssembly bindings, the built-in plugins, the web build, the preload and everything about windows.

**Documents then to change:** ADR-0006 and ADR-0014 through ADR-0041, `desktop.md`, the import table
in `AGENTS.md`.

## 9. Package

Both variants built on 2026-12-24 from the same sources, in MB of 1,000,000 bytes:

| Part                         | Node core | Rust core | Limit                  |
| ---------------------------- | --------- | --------- | ---------------------- |
| `fdash-server`, Linux        | none      | 15.7      |                        |
| `fdash-server.exe`           | none      | 17.1      |                        |
| `resources/core`, Linux      | 28.6      | 44.1      | 45.0                   |
| `resources/core`, Windows    | 28.6      | **45.4**  | 45.0                   |
| Whole app, unpacked, Linux   | 326.8     | 342.3     |                        |
| Whole app, unpacked, Windows | 415.5     | 432.3     |                        |
| AppImage                     | 142.8     | 149.1     | 178.3 (170 MiB)        |
| deb                          | 113.9     | 119.0     |                        |
| Windows as a 7z archive      | 111.8     | 115.9     | (the installer: below) |

The Rust core makes the app larger: the executable is bigger than the two bundles it replaces (about 2 MB) and brings
1.8 MB of licence texts.

**Open: the Windows tree is 0.4 MB over the staging's budget** (`MAX_BYTES`, `staged-shape.ts`), so
`package-desktop.mjs --rust-core` ends with an error there, in the release workflow's dry run too. The budget was not
raised. The largest thing that is not needed to run is the web build's source map (5.4 MB, `sourcemap: true` in
`apps/web/vite.config.ts`), in both variants and in the images; leaving it out of the staged tree would solve it.

How it is packaged:

- `package-desktop.mjs --rust-core` builds the executable and its licence texts (`tooling/rust/stage-core.mjs`) and stages
  them in place of the Node core; each system builds its own. The staged `package.json` names the core (`desktopCore`), the
  app runs that one, and the files are called `...-core-<version>-rust-...`. Without the option nothing changed.
- `release.yml` has the job `desktop-build-rust`, only for the dry runs, never for a tag. It has not run yet
  **(unverified)**.
- Linked on Ubuntu 24.04 the executable needs glibc 2.34; Electron's own files need 2.25. Systems between the two (Debian 11,
  Ubuntu 20.04, RHEL 8) run the app with the Node core but not with the Rust core. Two functions we call are from 2.34
  (`close_range`, `posix_spawn_file_actions_addclosefrom_np`), and so is what any program linked on such a system gets
  (`__libc_start_main`), so a lower limit takes an older build system and other code for both.
- The Windows installer was not built here: electron-builder runs a part of it to make the uninstaller. Its size is
  **(unverified)**; the 7z archive holds the same files.
- `fdash-server.exe` is unsigned like the app. Whether antivirus programs treat a second unsigned executable
  worse is **(unverified)**.

## 10. Tests and steps

**Tests**

- `e2e/electron` unchanged against both cores, on Windows and Linux, from source and packaged.
- Rust, over an in-memory link: the cases of `window-server.test.ts`, `create-fetch-handler.test.ts`,
  `app-request-guard` and `desktop-config`, translated.
- App, with a fake core: relay, new channel after a crash, pending calls fail, `window.closed` on reload.
- A process test like `core-main.process.test.ts` with the real executable and a plain Node parent: route
  call, `Range`, upload, `failed` on a broken configuration, `shutdown`, exit code 75.
- One stopped stream, then nine: thumbnails and route calls still arrive.
- Kill the core: the windows stay and work again. Kill the app: no process is left. Both systems.
- No listening port in the process tree; on Windows no second connection to the link's pipes.
- A plugin host and a plugin task under Electron in Node mode, with the permission model on.

**Steps**, each a commit or more that passes `pnpm check`. Steps 1 and 2 need no finished server; the others need
package I.

1. **Trial, thrown away: done on 2026-12-24**, except for the choice between A1 and A2, which needs a quiet machine
   (section 4). On Windows and Linux Electron's main process started the native program with `spawn` and an `ipc`
   entry: messages both ways, 40 MiB through the byte pipe intact, both forms of the answer intact, standard output and
   errors, exit code 75, and the end of the program both after `disconnect` and after the app was killed.
2. **Done on 2026-12-24.** Link messages in `contracts`, with the generated Rust types; `CoreLink` with its tests; credit and the
   buffer option in the Rust transport.
3. **Done on 2026-12-24.** Desktop mode: start, `ready`, `failed`, first configuration, `shutdown`, end on a closed link. Tested
   with a Rust parent; the app itself starts it in step 4.
4. **Done on 2026-12-24.** Window server: route calls and events. The app starts the core (`FDASH_DESKTOP_CORE=rust`), tries
   again after `EBUSY`, relays the windows and restarts it. The scheme serves the web build already, because without it there
   is no page. In the real app the folder of 10,000 entries was listed and a file copied.
5. **Done on 2026-12-24.** Scheme server: web build, content, renditions, plugin pages, downloads, uploads, installs. The app limits the
   open requests, because an answer waits there for its page. Tried with this Electron: a page that gives up a request before the
   answer begins is not reported (`request.signal` never fires), but the body of the late answer is then read or
   cancelled, so no request keeps its place.
6. **Done on 2026-12-24.** Plugin hosts and sandboxes on Electron's executable: a command, thumbnails, a folder download and the
   installation of a package.
7. **Done on 2026-12-24.** Crash and restart, `e2e/electron` with both cores, from source, on Windows and Linux: a killed core comes back
   under the same page, a killed app leaves no process, and the core's process tree listens on no port.
   Found by it on Linux: Node's `spawn` hands every descriptor of Electron without `CLOEXEC` to the core (profile files, sockets, the
   debugging port of a test run), so the core closes all but its streams and the link before it does anything else.
8. **Done on 2026-12-24**, but for the size of the Windows tree (section 9). Staging, packaging, release workflow, sizes. The packaged
   app passes `e2e/electron` with both cores on Windows (unpacked) and Linux (unpacked, and the content of the AppImage).
9. Measurement and report.

**Measurement.** `tooling/startup/measure-desktop.mjs`, same machine, packaged apps, cores alternating, medians:
memory of the whole process tree, package size, time to the window, to the roots and to the first 10,000 rows,
and additionally the main process's busy time. The script reads PSS on Linux only; Windows needs private memory. The values to beat, from
the workstation:

|                   | Window       | Roots        | 10,000 rows      | Memory of the tree     |
| ----------------- | ------------ | ------------ | ---------------- | ---------------------- |
| Linux, two runs   | 292 / 296 ms | 452 / 457 ms | 1,318 / 1,336 ms | 440 / 437 MB (PSS)     |
| Windows, two runs | 298 / 299 ms | 510 / 498 ms | 972 / 962 ms     | 473 / 451 MB (private) |

On the slower Linux machine the core process was 102 of 418 MB. That is the upper limit of what replacing it can
save there while no job runs; most of the rest is Chromium.

## 11. Not verified

| Point                                                                                            | Checked in        |
| ------------------------------------------------------------------------------------------------ | ----------------- |
| A1 or A2: main thread time of the forms on a quiet machine                                       | Repeat of step 1  |
| The pipes on Windows against another user and over the network (section 6, from the source only) | Open              |
| Size of the Windows installer, and the job `desktop-build-rust` of the release workflow          | Its first dry run |
| Antivirus and SmartScreen with a second unsigned executable                                      | By hand           |

Settled by the trial: the pipes of libuv against programs of the same user (section 6), and `spawn` with an `ipc`
entry for a native program from Electron's main process (step 1).
