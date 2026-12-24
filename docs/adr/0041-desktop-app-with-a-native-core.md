# ADR-0041: The desktop app reaches a native core through its main process

- **Status:** Accepted (owner, 2026-12-24: fdash goes with the Rust core)
- **Date:** 2026-12-24

## Context

The desktop app gets the Rust core as well (owner, 2026-12-24). Two accepted decisions assume a core in
JavaScript:

- ADR-0006: the core runs in an Electron `utilityProcess` and each window has a `MessagePort` straight to it, so
  the main process is not a hop on every call. It chose Electron because core, workers and plugin hosts run
  unchanged on its Node.
- ADR-0014, amendment 2026-12-23: Electron's links are message ports behind `ChannelPort`, because a port goes
  straight to each window without the main process.

A utility process runs only JavaScript, and a native process cannot receive an Electron port. Both rules
cannot hold for a Rust core that is a process of its own. The brief (section 14) is not contradicted: it asks for
a transport behind `CoreClient` and names IPC without a local port as the preferred one.

## Decision

For the desktop app with the Rust core, which is the only one once the Node core has left the repository
([plan](../progress/remove-node-core.md)):

1. The core is a child process of the Electron main process, `fdash-server desktop`, over the framed pipe link of
   ADR-0014 (its stdin and stdout, amendment of 2026-12-24 there). It opens no port.
2. The main process holds the other end of each window's `MessagePort` and passes the messages on as text, without
   looking into them. The page, the preload and the messages of the window's channel do not change.
3. Byte streams on this link have a credit window each, so a stopped reader does not stop the others.
4. The relay is one class behind an interface. Large answers travel as byte streams instead of text inside a
   JSON message. If the relay keeps the main thread busy for too long (rule for this choice: 8 ms for a listing of
   10,000 entries), it moves into a utility process of its own, which keeps the ports straight to the windows.
5. The app ships the official Node of nodejs.org for JavaScript plugins (`resources/node`), and the core starts plugin
   hosts and sandboxes on it. Electron's executable is no Node: its fuse `runAsNode` is off (amendment below).

The design is in [rust-desktop.md](../progress/rust-desktop.md).

## Alternatives considered

- **Relay in a utility process from the start.** Keeps "the main process is no hop" literally. One more Node
  process: 22 MB private memory on Windows and 33 MB PSS on Linux when fresh, and no faster for the page (measured without byte streams). Kept as the fallback in point 4.
- **HTTP on 127.0.0.1 with a token.** Reuses the server's transport, but opens a port to every program of the machine, needs an
  authentication fdash does not have, and still needs the `fdash:` scheme for a stable origin. ADR-0006 already
  prefers IPC for the first reason.
- **HTTP over a Unix socket or a named pipe.** Closed to other users, but has a name other programs of the user can open,
  makes the main process a hop as well, and needs access lists on Windows.
- **The core as a Node addon.** Keeps the ports, but is a second build of the core that the server does not use.
- **Leaving Electron** (Tauri, ADR-0006). Not examined: plugin hosts need Node, and the window code would be rewritten.

## Consequences

- ADR-0006 and the amendment of ADR-0014 are superseded for the native core in the point "straight to each window". The utility process
  that ran the Node core goes with that core.
- The main process handles the text of every call; large listings become its longest task.
- The main process must tell the core when a page goes away, and close the pages' ports when the core dies.
  Until now both followed from the ports.
- The reason to choose Electron changes: it stays for its windows only.

## Amendment: a Node of its own for plugins (owner, 2026-12-24)

Point 5 first said that plugin hosts run on Electron's executable in Node mode. The owner decided that the app brings its
own Node instead, because the desktop app may leave Electron one day and plugins must not depend on it. It also ends what only
Electron's Node opened past the permission model: its native modules through `process._linkedBinding`, and `.asar` archives.

- **One version for all:** `.node-version`, which CI uses as well; the image's Node is at least the minimum for plugins.
  `tooling/desktop/node-files.sha256` pins the archives, and `stage-node.mjs` takes only the executable and the licence, unchanged. No npm.
- **libatomic.** Node for Linux needs `libatomic.so.1`. Ubuntu's and Fedora's GTK packages do not bring it, so without it
  every plugin would fail there. The app ships Debian's (31 KB, pinned) and names its folder in `LD_LIBRARY_PATH` for the core, which
  hands that variable on to its children. A dependency of the deb alone would leave the AppImage broken.
- **Fuses.** `runAsNode` and `enableNodeOptionsEnvironmentVariable` are off in the package with the Rust core. The Node core
  runs its workers and plugins through `runAsNode`, so its package keeps Electron's defaults until that core is removed.
  `enableNodeCliInspectArguments` stays on: the end-to-end tests drive the packaged app through it, a plugin can start no
  program, and whoever can start the app with arguments of their choice already runs as the user.
- **Cost:** the size, in [rust-desktop.md](../progress/rust-desktop.md) section 9.

## Results of the trial (2026-12-24)

Details in [rust-desktop.md](../progress/rust-desktop.md), sections 4 and 6.

- **Pipes on Windows:** another program of the user could neither join nor take over the pipes libuv makes. It can guess
  their names and make a start fail with `EBUSY`, which the app answers by trying again. Another user and the network were
  not tried; the source gives them no better way. The design needs no change.
- **`spawn` with an `ipc` entry** works for a native program from Electron's main process on Windows and Linux.
- **Cost of the hop,** on a quiet machine, per listing of 10,000 entries (1.51 MB), medians for Windows / Linux in WSL: 1.9 / 2.7 ms
  of the main thread as a byte stream (worst batch 2.5 / 3.5 ms), 3.1 / 3.7 ms as text in a message. The page has the
  answer after 4.1 / 5.2 ms with the byte stream, 3.3 / 3.4 ms straight from a utility process, and 7.6 / 7.8 ms through
  a relay in one. That is under the rule of point 4: the relay stays in the main process, and the utility process
  is only a fallback. A relay there with byte streams was not measured.
- **The whole app,** packaged, Node core against Rust core, medians of 8 alternating runs: at rest 489 against 386 MB private memory
  on Windows and 456 against 430 MB PSS on Linux in WSL; the first rows of 100,000 files after 1,443 against 950 ms and
  4,471 against 924 ms. Native Linux was not measured; the gap there is probably smaller, because WSL makes Node slower.
  PSS moves shared pages between Electron and the core, so only the totals compare.
- **Main process and very large listings:** its memory grows by about 40 MB with a listing of 100,000 entries and falls back after
  a few listings or a minute; it is garbage, not a leak. The longest block of its main thread for such a listing was at most
  12 ms on Windows and 21 ms on Linux in WSL (medians 3 and 11 ms, on a machine that was not quiet).
