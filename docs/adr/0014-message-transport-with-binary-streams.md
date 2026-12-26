# ADR-0014: MessageTransport with JSON messages and raw binary streams

- **Status:** Accepted (owner decisions C1 and "large binary data", 2026-12-19)
- **Date:** 2026-12-19

## Context

The server talks to job workers and plugin hosts, and workers will talk to plugin sandboxes
(ADR-0013). The first implementation used Node's fork IPC directly in several places, which ties
every process to Node and makes a worker in another language (for example a Rust worker over stdio)
a rewrite. File content also has to cross these links (copy out of an archive, plugin reads, pack and
unpack). Sending it inside JSON messages means base64, which costs about a third more bytes and, as
measured, several times the CPU time.

## Decision

- **Port.** `MessageTransport` (`application/src/ports/message-transport.ts`) is the only way code on
  either side of a process link talks to the other side:
  - `send(message)` carries plain JSON values only (no Node types, no handles). Fork IPC uses
    `serialization: "json"`.
  - `onMessage`, `onConnect` (once, immediately when already connected), `onDisconnect` (once; after
    it `send` returns false and open streams fail), `close()`.
  - Binary streams: `openStream()` returns an `OutgoingBinaryStream` (`id`, `write` with
    backpressure, `end`, `abort`); `onStream` delivers `IncomingBinaryStream`s (async iterable of
    `Uint8Array`, `cancel`). A JSON message announces a stream by its id; the bytes follow on the
    stream.
  - `ManagedProcess` (from `ProcessLauncher`) extends it with `pid`, `onExit` and `kill`; the process
    exit event belongs there, not to the transport.
- **Rule.** Binary data over about 1 MiB (typically file content) never travels in a JSON message.
  Plugin RPC results for reads return a `streamId` (`vfs.read`, `source.read`).
- **Node adapter** (`adapters-node/src/process/stream-transport.ts`, `StreamTransport`): JSON over the
  fork IPC channel plus two dedicated pipes for bytes, fd 4 (parent to child) and fd 5 (child to
  parent); stdio of a forked child is `["ignore", "inherit", "inherit", "ipc", "pipe", "pipe"]`. Frames
  are `[u32 streamId][u32 length][bytes]` big endian; length 0 ends a stream, `0xFFFFFFFF` aborts it;
  writes are split into frames of at most 1 MiB so streams interleave; the reader parses frames
  without copying payloads and pauses the pipe when more than 8 MiB are buffered across streams. The
  child side (`connectToParent`) opens the fds with `fs.createReadStream` and `fs.createWriteStream`,
  which work under `--permission` (a `net.Socket` on an fd would need `--allow-net`).
- **Where bytes do not cross a process link at all.** On-disk copies and moves are done by the worker
  directly through its VFS providers; downloads and uploads are streamed by the server over HTTP.
  Plugin pages in the browser read a file through a short-lived capability URL over HTTP (frame
  `file.url`), never through messages. The transport carries bytes only where a plugin or a mount
  source lives in another process.
- **Tests.** `stream-transport.perf.test.ts` (serial perf run) with real processes: JSON plus connect, disconnect and exit;
  abort; peer death fails open streams; 1 GiB in each direction must take at most 3 times a bare pipe
  of the same size (floor 0.5 s) and under 30 s; a negative control proves base64 over JSON would fail
  that limit (measured on 256 MiB). Local results: bare pipe about 0.35 s/GiB, transport about
  0.7 s/GiB child to parent and 1.0 s/GiB parent to child, base64 over JSON about 3.3 s/GiB.
  `tooling/architecture/src/ipc-boundary.test.ts` fails when code outside the transport adapters uses
  `process.send`, `process.on("message")` or similar directly.
- In-memory pair for tests: `createTransportPair()` in `@fdash-app/application/testing`.

## Alternatives considered

- Fork IPC with base64 for bytes: simplest, but measured at about 10 times a bare pipe per GiB.
- Fork IPC `serialization: "advanced"` (structured clone with `Buffer`): Node-only, still copies
  every chunk through the IPC channel, and would let non-JSON values into the protocol.
- A Unix socket or TCP per link: needs `--allow-net` under the permission model and a rendezvous;
  Windows named pipes later. Inherited pipes need neither.
- One pipe multiplexing JSON and bytes: JSON then waits behind large frames (heartbeats and cancel
  would be delayed); separate channels keep control messages prompt.

## Consequences

- A worker in another language implements the same framing over stdio (JSON lines on one stream,
  frames on another); the change scenario "Rust worker over stdio" needs a new adapter only.
- Windows support needs the fd inheritance checked (libuv supports extra stdio pipes on Windows).
- Each side must consume or cancel every incoming stream; otherwise backpressure stalls the pipe.

## Amendment 2026-12-20 (M3 review)

Worker protocol version 2: `nextCompletedSteps` and `completedSteps` page the refs of completed steps on resume (F-07); the `cleanup` job kind removes partial files of interrupted jobs off the server process (P-8). A version mismatch is reported as `UNSUPPORTED` with reason `incompatibleWorkerProtocol` (G19).

## Amendment 2026-12-23 (M6, G16)

The byte framing is defined in one place, `@fdash-app/contracts` `ipc/framing.ts` (constants,
`encodeFrameHeader`, `nextStreamId`, `FrameDecoder`, tested in `framing.test.ts`), together with the
rules a peer follows: ids per direction from 1 with 0 reserved, announcement and first frame in
either order, frames of at most 1 MiB, a receiver buffer of 8 MiB, cancel local to the receiver,
an abort's reason sent as JSON. `StreamTransport` uses that module and closes a link whose bytes are
not frames (id 0, a payload length above 1 MiB). It lives in contracts, not in the Node adapter, so
a peer in another language reads the format from the same definition the server uses.
docs/architecture/rust-processes.md describes the frames of today (ADR-0043).

Worker protocol 9 (G45): `start` roots carry `capabilities.nameRules`, and a worker may ask the
`invalidName` question. Protocol 8 to 9 is otherwise unchanged.

Worker protocol 10 (2026-12-23): steps are recorded before they begin. The worker sends
`stepsIntended { batch, steps }` and changes nothing for them until `intentsRecorded { batch }`;
`recordedSteps` and `nextRecordedSteps` replace `completedSteps` and `nextCompletedSteps` and carry
each step's state (`done`, `skipped`, or `started` with its target and intent) instead of a ref.
docs/architecture/file-jobs.md describes the rules.

Worker protocol 11 (2026-12-23): `start` carries `synchronousFileCalls` (ADR-0039).

Worker protocol 13 (2026-12-24): a recorded step that is `done` carries its `target` and, without a source
item, its `intent`, so the worker sees whether the result is still there.

Worker protocol 14 (2026-12-24): the source of an intent may carry `bornUncertain` (its creation time may
be its change time), and a job of a `cleanup` may carry `unbounded` (no limit on the entries looked at).

Worker protocol 15 (2026-12-24): an intent may carry `weak` (an equal file number and creation time do not
prove its source, docs/architecture/file-jobs.md).

Worker protocol 18 (2026-12-26): `start` carries `fileEdits`; the intent of an edit carries `edit` (the digest of the new file and the mark of
the old one, ADR-0049), and `intentsRecorded` may carry `failed`: the record is not stored, and the step must not happen.

Worker protocol 12 (2026-12-24): each job of a `cleanup` carries `files`, partial files to remove by
their exact paths.

## Amendment 2026-12-23: the desktop app's Electron links

The desktop app (ADR-0006) links its main process, the core's utility process and its windows
through Electron message ports behind `ChannelPort` (`contracts/src/ipc/desktop-channel.ts`), not
through `MessageTransport`. Electron offers no pipes between these processes, and a port transfers
straight to each window without the main process as a hop. The rules of this ADR still hold on
those links: messages carry JSON text (never large structured clones), and bytes go as credit-paced
frames of at most 256 KiB on a byte channel, never inside a JSON message. The core's own children
(workers, plugin hosts, sandboxes) keep `MessageTransport` unchanged. Principle 15 in AGENTS.md
names this exception.

## Amendment 2026-12-24: the Rust core's links are stdin and stdout

The Rust core and its children (job workers, plugin hosts, sandboxes, and the core of the desktop app as a
child itself) no longer imitate Node's IPC channel. The parent writes to the child's stdin and reads its
stdout; stderr is the log and no part of the link. Messages and byte streams share the two pipes in frames
with a 12-byte header, integers big endian:

```
[u8 0xFD][u8 kind][u16 sequence][u32 stream][u32 length][payload]
```

The kinds are message (JSON in UTF-8, at most 64 MiB), data (at most 256 KiB), end, abort, credit and close.
The length of an abort is a number for the reason, 0 to 255, 0 for none; what it means is up to the two sides (toward a
plugin: the place of the code in `error-code`, from 1).
The one definition with all rules is `@fdash-app/contracts` `ipc/link-frames.ts`; Rust is checked against it by
vectors. The port `MessageTransport` and the messages do not change.

- **Why one pipe each way after all.** Extra descriptors reach a Node child on Windows only through the C
  runtime's undocumented table of handles, which is what had to go. The objection above (messages wait behind
  large frames) is answered by the format: small frames, a message is written before every stream frame that waits, and
  the receiver never stops reading. Each stream has 2 MiB of credit instead of 8 MiB shared by all, so a stream
  nobody reads stops itself only.
- **What a plugin prints cannot corrupt the link silently.** `connectToParent` takes descriptors 0 and 1 and
  points `process.stdout` and `console.log` at stderr. Code that writes to descriptor 1 itself is found: 0xFD is in no
  UTF-8 text, so printed text is refused at its first byte; the sequence number exposes a whole frame
  that somebody else wrote, at the latest with the process's own next frame. The parent then ends that one process
  (`protocolError`) and logs why. A plugin that forges messages with the right number gains
  nothing: its process could always say anything a plugin host may say.
- **The close frame** ends a link besides the end of the pipe, because Node on Windows does not close its
  descriptors 0 to 2 when asked to.
- **No thread of Node's pool.** The child uses both descriptors as sockets of its event loop. Reads and writes in the pool,
  as on descriptors 4 and 5, waited behind the plugin's own work there (compression, hashes, files). A larger pool only moves that
  limit, and synchronous writes would leave the waiting read in it. A socket on an inherited descriptor needs no
  `--allow-net`.
- **Memory of the receiver.** Credit limits the bytes of one stream. The Rust core also limits what all streams of a
  link cost it (256 MiB, with a fixed cost for each part and stream), and reads at most 100 streams of a plugin's
  answers at a time, so that only a hostile process reaches that limit. The messages of a child count into the same
  256 MiB until they are handled: a request until it is answered, an announced stream id (`$/stream`) until the
  stream is taken or dropped, a log line of a job until it is stored or dropped. A full link is not read for as long as
  what it holds gets less, so a child that sends much is slowed down; after 10 s without any progress the child is
  ended. A single message whose values alone are estimated at more than 256 MiB is refused at once as too large. A
  plugin process that leaves more than 256 MiB of messages to it unread is ended too. Messages of a parent have no
  such limit, because a plan may be large.
- **Consequence:** a finished sender that ends while nobody reads its stream can leave at most 2 MiB behind; for
  more it waits for its reader.
- The Node core keeps the link described above for its Node children until it leaves the repository, and
  uses the new one for the Rust worker. `connectToParent` serves both.
