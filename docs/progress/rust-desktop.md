# The desktop app on the Rust core (package X)

**Finished.** Today's app is described in [desktop.md](../architecture/desktop.md); what this design says about the Node core and its
utility process is history ([ADR-0043](../adr/0043-the-core-is-written-in-rust.md)).

Design, 2026-12-24, accepted by the coordinating session as a working basis. Done so far: the trial (step 1;
results in sections 4 and 6, its code is not part of the repository), the two ends of the link (step 2), the start
and end of the core (step 3), the windows (step 4), the scheme (step 5),
plugin processes (step 6), the tests of the running app (step 7), the packages (step 8) and the measurement (step 9). Part of [rust-plan.md](rust-plan.md);
today's app is described in [desktop.md](../architecture/desktop.md). Linux and Windows only. What was
not checked is marked **(unverified)**; every such point is listed again in section 11.

The way the windows reach the core differs from two accepted decisions, so it has an ADR of its own,
[ADR-0041](../adr/0041-desktop-app-with-a-native-core.md), accepted on 2026-12-24.

## 1. In short

- `fdash-server desktop` runs as a child process of the Electron main process. Both talk over the
  framed pipe link that servers, workers and plugin hosts already use. Nothing listens on a port.
- The page notices nothing: the web build, the preload, `DesktopClientMessage`, `DesktopCoreMessage` and the
  `fdash:` scheme stay. Only the far end of the window's port moves from the core into the main process.
- Price: the main process now handles the text of every route call. On a quiet machine that is 1.9 ms
  (Windows) and 2.7 ms (Linux in WSL) of its time for a listing of 10,000 entries, so the relay stays there. The
  same relay can still move into a small utility process.
- Electron stays, and with it Node: it draws the windows and runs the plugin hosts. The package gets
  hardly smaller. What Rust can save is memory and start time of the core, and that is measured.

## 2. The options

A native program cannot receive an Electron `MessagePort`. So with any core outside a JavaScript
process, something in JavaScript stands between a window and the core.

| Option                                                     | For                                                                                                                        | Against                                                                                                                                                                                                                                                                                                                   |
| ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **A1. Framed pipe link, relay in the main process**        | No port, no secret, no extra process. The Rust end exists and is tested. Same rules as every other process link (ADR-0014) | The main process is a hop for route calls. A listing of 10,000 entries is about 1.8 MB of JSON text. A new Rust transport (window server, scheme server) and a link class in the app                                                                                                                                      |
| **A2. The same link, relay in a utility process**          | The main process stays out of the route calls, as ADR-0006 wants. Today's `CoreProcess` and ports hardly change            | One more Node process, which takes back part of the saved memory (the Electron spike measured about 20 MB PSS for a separate core process; a bare relay took 22 MB private on Windows and 33 MB PSS on Linux when fresh, section 4). Two things to restart instead of one                                                 |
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

**Start.** `spawn(<resources>/core/fdash-server, ["desktop"], { stdio: ["pipe", "pipe", "pipe"],
windowsHide: true })`, an explicit environment, no shell. The link is stdin and stdout (ADR-0014, amendment of
2026-12-24); the trials below still used Node's IPC channel and two more pipes.

1. The first message on the link is `start`: state folder, app folder, version, the Node executable for
   plugin hosts and the home folder for the first `fdash.toml`. It is not on the command line, where other
   users could read the paths.
2. The core writes `fdash.toml` when there is none (as `desktop-config.ts` does), starts, and answers `ready`
   with its version or `failed` with the text for the error box. The limit stays 60 s.
3. Its standard error goes into the app's log. The Rust core writes one JSON object
   per line in the form of today; the two lines the e2e test looks for stay the same.

The new mode `Desktop` in `rust/crates/server/src/mode.rs` is chosen by the first argument. Without a link
in its environment it ends with an explanation instead of waiting for ever.

**End.** `shutdown`, then up to 10 s, then `kill`, as today.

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
renderer ──MessagePort──▶ main process (CoreLink) ──stdin, stdout: frames──▶ fdash-server desktop
         ──fdash: request─▶ protocol.handle ───────────────────────────────────▶   ├─▶ workers (same executable)
                                                                                 └─▶ plugin hosts (the app's own Node)
```

`CoreLink` is the app's end of the link: a small class over the framing of
`packages/contracts/src/ipc/link-frames.ts`. It cannot be the one of `adapters-node`, which the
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
real answer for a folder of 10,000 files (1.51 MB). "Direct" is a utility process that answers from memory, in place of the
Node core. The forms alternated, 30 batches of 25 calls each, on a quiet machine on 2026-12-24 (Linux in WSL). Medians
(quartiles) in ms: the processor time of Electron's main thread per call, and the time from the call to the parsed answer in
the page.

| Form       | Windows, main thread | Windows, page    | Linux, main thread | Linux, page      |
| ---------- | -------------------- | ---------------- | ------------------ | ---------------- |
| Direct     | 0                    | 3.3 (3.1 to 3.5) | 0.01               | 3.4 (3.4 to 3.7) |
| 1, message | 3.1 (1.9 to 4.4)     | 7.6 (7.3 to 8.1) | 3.7 (3.6 to 3.7)   | 7.8 (7.4 to 8.1) |
| 2, stream  | 1.9 (1.2 to 2.5)     | 4.1 (4.0 to 4.5) | 2.7 (2.7 to 2.8)   | 5.2 (5.0 to 5.7) |
| 3, utility | 0                    | 7.6 (7.3 to 7.9) | 0.02               | 7.8 (7.5 to 8.1) |

Windows counts thread time in steps of about 16 ms, so its values are only good as averages over a batch. Two earlier runs
of the trial on a loaded machine gave the same order with values up to about twice as high.

**Choice (2026-12-24): A1 with form 2.**

- Its worst batch averaged 2.5 ms on Windows and 3.5 ms on Linux, under the 8 ms of the rule below.
- Form 3 frees the main thread, but is as slow as form 1 for the page and costs one more process: when fresh 22 MB private
  memory on Windows and 33 MB PSS on Linux, after the runs 36 and 118 MB (garbage not yet collected). Form 3 with streams was
  not measured.
- In the design only texts over 64 KiB go as a stream (`LINK_TEXT_MAX_LENGTH`; the threshold was not measured).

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

**One slow reader must not stop the others.** A paused video or download must not stop a thumbnail. So each stream gets a credit window
as large as the ports have today, 1 MiB (4 frames of 256 KiB), then the sender waits for `stream.credit`. Credit counts
bytes, not frames as on the ports, because a pipe hands frames over in pieces. A side that sends more than its credit
breaks the protocol, which ends the link.

The number of open scheme requests is limited too: one constant, `MAX_OPEN_SCHEME_REQUESTS`, 64 to begin with, that is at
most 64 MiB in the worst case; more requests wait. Since 2026-12-24 the frames of every link have credit of their own, 2 MiB
for a stream. `stream.credit` is stricter, so that one never holds anything up here. It could take its place, which
would save the message; that is left for later, because it changes the messages.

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
  - The attempts were made on five pipes; now there are three (stdin, stdout, stderr), made by the same code.
  - So `CoreProcess` must treat `EBUSY` from `spawn` as a reason to try again, a few times, instead of showing the error box.
    Workers and plugin hosts of the Node core are started through the same libuv code, so this is not new to fdash.
  - Not tried, only concluded from the source: the same attempts by another user of the machine and over the network.
- **Pages:** only the app's own frame gets a port (`isAppFrame`). Plugin pages stay in their sandbox
  with an opaque origin and only reach what the scheme's rules allow, as today.
- **Programs of the same user** can read the user's files and memory without fdash. They are not defended
  against, neither today nor here.

## 7. What Node is still needed for

| Process                                     | Today           | With the Rust core                     |
| ------------------------------------------- | --------------- | -------------------------------------- |
| Main process, windows                       | Electron        | Electron                               |
| Core                                        | Electron's Node | `fdash-server desktop`                 |
| Workers                                     | Electron's Node | `fdash-server`, started by the core    |
| Plugin hosts and sandboxes (ADR-0003, 0013) | Electron's Node | a Node of the app's own, see section 9 |

The app with the Rust core brings the official Node (ADR-0041, amendment; `resources/node`), and the main process names it in the
link's `start` message:

- The core starts plugin hosts and sandboxes on it, its workers do the same. Electron's executable is no Node there: the fuse
  `runAsNode` is off, and nobody sets `ELECTRON_RUN_AS_NODE`.
- On Linux the app names the folder of the `libatomic` it brings in `LD_LIBRARY_PATH`, and `child_environment` in Rust hands it on to every
  child, because the workers start plugin sandboxes themselves.
- In an AppImage that Node lies in the mounted image, which exists as long as the app runs. The core must therefore never
  outlive the app (section 3).
- Until 2026-12-24 plugins ran on Electron's executable in Node mode under this core too, which worked on both systems.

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

Both variants built on 2026-12-24 from the same sources, in MB of 1,000,000 bytes, without the source map of the web
build (it was 5.4 MB in either tree, and the Windows tree with the Rust core was over its limit with it):

| Part                         | Node core | Rust core | Limit           |
| ---------------------------- | --------- | --------- | --------------- |
| `fdash-server`, Linux        | none      | 15.9      |                 |
| `fdash-server.exe`           | none      | 17.3      |                 |
| `resources/core`, Linux      | 23.2      | 38.9      | 45.0            |
| `resources/core`, Windows    | 23.2      | 40.2      | 45.0            |
| Whole app, unpacked, Linux   | 321.4     | 337.1     |                 |
| Whole app, unpacked, Windows | 410.1     | 427.1     |                 |
| AppImage                     | 141.4     | 147.8     | 178.3 (170 MiB) |
| deb                          | 112.7     | 117.8     |                 |
| Windows as a 7z archive      | 110.7     | 114.9     |                 |

The Rust core makes the app larger: the executable is bigger than the two bundles it replaces (about 2 MB) and brings
1.8 MB of licence texts.

**With a Node of its own for plugins** (ADR-0041, amendment), the Rust core's package of the same day, in MB:

| Part                         | Before | After | Node adds | Limit           |
| ---------------------------- | ------ | ----- | --------- | --------------- |
| `resources/node`, Linux      | none   | 153.9 |           |                 |
| `resources/node`, Windows    | none   | 100.7 |           |                 |
| Whole app, unpacked, Linux   | 337.1  | 491.1 | 154.0     |                 |
| Whole app, unpacked, Windows | 427.1  | 527.9 | 100.8     |                 |
| AppImage                     | 147.8  | 199.4 | 51.6      | 227.5 (217 MiB) |
| deb                          | 117.8  | 155.9 | 38.1      |                 |
| Windows as a 7z archive      | 114.9  | 139.1 | 24.2      |                 |

The official Linux executable is 153.7 MB because it still has its symbols; stripping it would make it another file than the
one nodejs.org signs for, so it is shipped as it is. `resources/core` and its limit did not change. The AppImage's limit
grew with it, by the same margin as before (about 14 %); the one of the Node core's package stays at 178.3.

How it was packaged next to the Node core. Since step 5 of [remove-node-core.md](remove-node-core.md) the Rust core is the only one:
no option, no `-rust` in the names, one job `desktop-build` for dry runs and tags (docs/releasing.md "Desktop line"):

- `package-desktop.mjs --rust-core` builds the executable and its licence texts (`tooling/rust/stage-core.mjs`) and stages
  them in place of the Node core; each system builds its own. The staged `package.json` names the core (`desktopCore`), the
  app runs that one, and the files are called `...-core-<version>-rust-...`. Without the option nothing changed.
- `release.yml` had the job `desktop-build-rust`, only for the dry runs. It passed on both systems in the runs 51627864512 and
  51632910940.
- Linked on Ubuntu 24.04 the executable needs glibc 2.34; Electron's own files need 2.25. Systems between the two (Debian 11,
  Ubuntu 20.04, RHEL 8) run the app with the Node core but not with the Rust core. Two functions we call are from 2.34
  (`close_range`, `posix_spawn_file_actions_addclosefrom_np`), and so is what any program linked on such a system gets
  (`__libc_start_main`), so a lower limit takes an older build system and other code for both.
- The Windows installer was not built here: electron-builder runs a part of it to make the uninstaller. The one of the run
  51632910940 has 166.2 MB, that with the Node core 134.0 MB.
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

1. **Trial, thrown away: done on 2026-12-24**, with the choice between A1 and A2 repeated on a quiet machine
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
8. **Done on 2026-12-24** (sizes in section 9). Staging, packaging, release workflow, sizes. The packaged
   app passes `e2e/electron` with both cores on Windows (unpacked) and Linux (unpacked, and the content of the AppImage).
9. **Done on 2026-12-24.** Measurement ("Measurement" below) and the choice between A1 and A2 (section 4).

### Measurement

`tooling/startup/compare-desktop.mjs`, packaged apps from the same sources (2c384b34) on the same quiet machine, 2026-12-24. The
cores alternate, 8 runs each after one that only warms up, every run with a fresh data folder. Medians (lowest to highest);
times in ms, memory in MB of 1,000,000 bytes.

Windows, unpacked app, private memory:

| What                              | Node core              | Rust core              |
| --------------------------------- | ---------------------- | ---------------------- |
| Start to the window               | 265 (234 to 473)       | 211 (164 to 365)       |
| Start to the first 10,000 listing | 854 (748 to 1,076)     | 680 (651 to 889)       |
| Listing of 100,000, first rows    | 1,443 (1,431 to 1,456) | 950 (946 to 963)       |
| 20 new thumbnails                 | 533 (515 to 575)       | 442 (440 to 447)       |
| Copy of 2,000 files of 4 KB       | 2,755 (2,746 to 2,771) | 1,395 (1,383 to 1,416) |
| At rest, core                     | 120 (101 to 124)       | 11 (11 to 13)          |
| At rest, Electron                 | 368 (354 to 374)       | 375 (368 to 383)       |
| At rest, whole app                | 489 (456 to 497)       | 386 (381 to 394)       |
| After 100,000, core               | 262 (223 to 264)       | 11 (11 to 12)          |
| After 100,000, Electron           | 516 (508 to 532)       | 564 (560 to 574)       |
| After 100,000, whole app          | 776 (750 to 791)       | 576 (571 to 584)       |

Linux, unpacked app in a container in WSL, PSS:

| What                              | Node core              | Rust core        |
| --------------------------------- | ---------------------- | ---------------- |
| Start to the window               | 260 (252 to 267)       | 189 (187 to 205) |
| Start to the first 10,000 listing | 1,202 (1,188 to 1,215) | 476 (457 to 485) |
| Listing of 100,000, first rows    | 4,471 (4,210 to 4,524) | 924 (857 to 952) |
| 20 new thumbnails                 | 619 (610 to 636)       | 497 (489 to 505) |
| Copy of 2,000 files of 4 KB       | 608 (606 to 650)       | 364 (363 to 365) |
| At rest, core                     | 89 (89 to 90)          | 21 (19 to 25)    |
| At rest, Electron                 | 366 (364 to 367)       | 409 (403 to 410) |
| At rest, whole app                | 456 (453 to 457)       | 430 (422 to 434) |
| After 100,000, core               | 240 (237 to 241)       | 29 (20 to 38)    |
| After 100,000, Electron           | 515 (513 to 517)       | 594 (589 to 595) |
| After 100,000, whole app          | 754 (751 to 758)       | 621 (610 to 632) |

"At rest" is 5 s after the 10,000 listing, "after 100,000" is 5 s after that one. How to read it:

- **Compare the whole app.** Electron is not quite the same for both: with the Rust core the relay runs in its main process, which
  grew by about 43 MB with the listing of 100,000 (see below).
- **PSS shares out common pages.** The Node core runs on Electron's program and takes over part of its cost; with the Rust core
  that part probably falls back on Electron. The totals are not affected.
- **The gap on Linux is probably larger than on native Linux.** WSL makes hand-offs between threads dear, which hurts Node
  ([rust-plan.md](rust-plan.md)). Native Linux was not measured.
- The main process spent 32 ms of processor time on the listing of 100,000 with the Rust core and 23 ms with the Node core on
  Windows, 92 and 34 ms on Linux.

**The main process gives the memory back.** The listing of 100,000 opened 10 times (first and last rows), with 10,000 in between, one
run per system with the Rust core; memory of the main process alone, 5 s after each listing, in MB:

| System       | At rest | After listings 1 to 10                           | 60 s after the last |
| ------------ | ------- | ------------------------------------------------ | ------------------- |
| Windows      | 83      | 125, 150, 172, 74, 125, 162, 75, 125, 161, 74    | 78                  |
| Linux in WSL | 115     | 158, 186, 187, 205, 153, 173, 108, 160, 173, 178 | 107                 |

It is garbage that V8 collects after some listings, not a leak: the level falls below the one at rest again and
again, and after a collection 7 MB of JavaScript objects are left. With the Node core the main process stays level (72 to 78 MB and
92 to 97 MB). Nothing is changed for it.

**The longest block of the main thread** while the listing of 100,000 is opened and scrolled to its end, seen by a loop of
`setImmediate` calls, 20 listings per system in two runs: on Windows median 3 ms, at most 12.0 ms; on Linux in WSL median 11.4 ms,
at most 20.8 ms, and 4 of 20 were longer than a frame at 60 Hz (16.7 ms). Usually one block per listing is that long.
Other checks could run on the machine at the same time, and the values scatter, also in the repetition. The rule of 8 ms in section 4
is about 10,000 entries, so it does not apply here.

## 11. Not verified

| Point                                                                                            | Checked in |
| ------------------------------------------------------------------------------------------------ | ---------- |
| The pipes on Windows against another user and over the network (section 6, from the source only) | Open       |
| Antivirus and SmartScreen with a second unsigned executable                                      | By hand    |
| Times and memory on native Linux (measured in WSL only)                                          | Open       |
| A2 with byte streams, and the threshold `LINK_TEXT_MAX_LENGTH`                                   | Open       |

Settled by the trial: the pipes of libuv against programs of the same user (section 6), and `spawn` with an `ipc`
entry for a native program from Electron's main process (step 1).
