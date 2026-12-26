# Processes

Part of the [architecture overview](../architecture.md). The rules are in ADR-0014 (amendment of 2026-12-24)
and ADR-0040; the format in `packages/contracts/src/ipc/link-frames.ts`.

A child is linked to the process that started it by its stdin (from the parent) and its stdout (to the parent).
Its stderr is the log. Job workers, plugin hosts, the plugin sandboxes of a worker, the process that asks a plugin repository
(`modules/plugin-repositories/repository-protocol.ts`: one request, one answer, then it ends) and the core of the desktop app under Electron all have this link.

| Part                                            | What it does                                                                                                                                                                                                                                                                                                       |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `fdash-contracts`, `ipc/link_frames.rs`         | Encoder and decoder of the frames, checked with the TypeScript ones by the same vectors                                                                                                                                                                                                                            |
| `fdash-os`, `process/`                          | Starts a child with exactly its handles, waits and kills; `parent_link` takes the two ends in a child                                                                                                                                                                                                              |
| `fdash-adapters`, `process/link_writer.rs`      | One thread writes: messages and credit first, then frames of streams, at most two under way for each                                                                                                                                                                                                               |
| `fdash-adapters`, `process/link_reader.rs`      | One thread reads and stops only while the link is full (`link_memory.rs`); short parts are copied, so none keeps the memory of a whole read                                                                                                                                                                        |
| `fdash-adapters`, `process/incoming_streams.rs` | Keeps what a reader has not taken, at most 2 MiB for each stream, and grants credit as it reads. Each part and each stream counts into the memory of the link with a fixed cost                                                                                                                                    |
| `fdash-adapters`, `process/link_memory.rs`      | What a link holds: unread streams, and from a child also messages, counted before they are parsed, with their values. At 256 MiB nothing more is read until some of it is handled; after 10 s without progress the link is broken. A message counts until its `Held` is dropped, so whoever puts it off keeps that |
| `fdash-application`, `ports/waiting_lines.rs`   | The log lines of a job that wait to be stored: stored together, and above 500 the oldest give way to a line that says how many. The supervisor of the worker adds them, and an event tells the coordinator of the first one                                                                                        |
| `apps/plugin-host`, `link/`                     | The Node side in a plugin process.                                                                                                                                                                                                                                                                                 |
| `apps/desktop`, `shared/core-link/`             | The desktop app's side, a copy of its own: apps do not import each other                                                                                                                                                                                                                                           |

- **A broken link.** Bytes that are no frame, a frame out of order, a length over its limit, a message that is not
  JSON or more bytes than allowed arrive as `LinkEvent::Invalid`, once, before `Disconnected`. The pools of
  workers and plugin hosts then kill the process and report a protocol error. A child ends itself.
- **Slow readers.** At most 100 answers of a plugin process that are streams (files of an archive, renditions) are read
  at a time (`plugins/open_reads.rs`); more wait for one to end, at most as long as their call may take. So readers that are
  only slow stay below the limit of the link.
- **A link that ends alone.** A plugin process that goes on for 2 s after its link has ended, without having been asked to stop, is
  killed and counts as crashed. A worker is ended by its heartbeat.
- **A job that no message can carry** (over 64 MiB) fails with `UNSUPPORTED` before its worker gets anything of it.
- **Node's thread pool.** `connectToParent` uses stdin and stdout as sockets of the event loop, so a plugin that keeps the pool
  busy is still reached and heard.
- **Printing in a child.** After `parent_link` or `connectToParent` its stdin is empty and its stdout is its stderr.
- **Tied to the parent.** On Windows a child is created inside a job object of its own (`PROC_THREAD_ATTRIBUTE_JOB_LIST`), never
  put there afterwards, and the system ends the job with the last handle to it, which only the parent has. So there is no
  moment in which a parent that ends leaves a child, whatever job the parent itself is in (Electron, cargo and CI have theirs).
  Linux has no such tie: a child is never stopped there, so it runs, reads the end of its link and ends, also when the
  parent is gone before it reads. What cannot read, a JavaScript plugin in an endless loop, waits for the next start of the
  server ([plugin hosts](plugin-hosts.md)). `PR_SET_PDEATHSIG` is not used: it follows the thread that started the child, not the
  process. `fdash-os/tests/killed_parent.rs` kills a parent while it starts children.
- **The end.** Closing sends what was sent before, then a `close` frame, then ends the pipe. A child ends with its link.
- **Measuring.** `cargo run --release -p fdash-adapters --example link_speed -- <link_peer>` shows start time, message
  times and throughput; by hand only, on a quiet machine. The timing tests (`tests/link/timing.rs`) hold 1 GiB
  against a bare pipe.
- **What the bounds cost** (2026-12-25, quiet machine, medians of 5 runs; before the memory of a link was
  bounded, `link_memory.rs`, and after). 1 GiB to the parent: 276 against 530 ms on Linux, 462 against 541 ms on Windows; to the
  child 258 against 364 ms and 172 against 172 ms. That is still about 2 GB/s, more than the disks give it, so nothing was
  done about it. A message there and back stays at 0.2 ms and 0.03 ms.
