# ADR-0040: Where the Rust core differs from the Node core

- **Status:** Proposed (2026-12-24)
- **Date:** 2026-12-24

## Context

The Rust core (ADR-0021, amendment 2026-12-24) keeps the layers, ports, contracts and process
boundaries of the Node core. In a few places a literal translation would be poor Rust, or the
operating system offers more than Node exposes. Each such place is listed here, so that a difference
that is not in this list is a bug.

## Decision

1. **The file port has a blocking form.** `VfsProvider` becomes `BlockingVfs`, with the same methods
   and promises but plain function calls. The local provider and the job executor use it. The server
   uses the asynchronous `VfsProvider`; an adapter runs a `BlockingVfs` on a bounded thread pool,
   one task per listing or batch. A mounted archive in a worker implements `BlockingVfs` by waiting
   for its sandbox's answer. Reason: the worker serves one job and has nothing else to do while it
   waits (ADR-0039); an async runtime there would cost memory and hand-offs only.
2. **The heartbeat has its own thread and watches the file thread.** In Node a hung synchronous call
   stops the heartbeat by itself; a separate thread would hide it. The file thread therefore marks the
   beginning and end of each watched call, and the heartbeat stops while one is running for longer than
   a heartbeat interval. Watched are the calls that Node makes synchronously (metadata, and the first
   256 KiB of a file). The rest of a larger file and every `fsync` are not, because they may rightly
   take long.
   A disk that has to wake up must not get its job killed: a call is watched only when one of the same
   kind was answered within the last 5 seconds, which is the condition under which Node makes it
   synchronously (ADR-0039, "Sleeping disks"). A listing, metadata and reading count for their folder;
   changes (creating, renaming, removing) and writing count for the whole root. The first listing of a
   folder takes its proof for metadata back, a folder the job makes is proven, and a call that failed
   counts as answered. So the first call of each kind is never watched. Node lets no other call on the root
   begin while an unwatched one runs; the one file thread of Rust gives that by itself.
   With `jobs.synchronousFileCalls: false` nothing is watched. Node stops watching a root it found
   slow (its 16 points); Rust has no such switch.
3. **Files are opened relative to a directory handle.** Linux `openat2` with `RESOLVE_BENEATH`, an
   `openat` walk without following links where that call is missing or forbidden, handles on Windows. This closes the race between
   check and use that ADR-0004 accepts for Node. Results are the same: a link that stays in the root is
   followed, one that leaves it is `OUTSIDE_ROOT`.
4. **A killed process takes its children with it on Windows** (a job object per child). Node kills
   the child alone, whose own children end when their link closes. Linux keeps process groups.
5. **One executable** with the modes `server` and `worker`, instead of two entries.
6. **Two more crates than layers.** `fdash-json` has what the JavaScript language gives the Node core:
   text that may hold a lone surrogate, JSON values, numbers as text. `fdash-os` holds all `unsafe` code
   (system calls, starting processes) behind a safe interface. It supports Linux and Windows only; the
   Node core also runs on macOS (owner, 2026-12-24: out of scope for now).
7. **Responses are not validated at runtime in release builds.** Node checks each response against its
   schema. In Rust the response types are generated from the same schemas; debug builds and tests
   validate, and `FDASH_VALIDATE_RESPONSES=1` turns it on. The comparison reports both, and compares
   the figure with validation on with Node first.
8. **Limits of the JSON reader.** JSON nested deeper than 512 levels is refused as invalid; Node has no
   limit of its own, and in Rust a deep value could exhaust the stack. A key `__proto__` is dropped
   when a text is read. In the texts of issues a lone surrogate is U+FFFD, and a URL with a
   lone surrogate is refused where `z.url()` accepts it.
9. **The version of Unicode** is that of the compiler (18 in Rust 1.100), not of ICU in Node (17 in Node
   26). Letters and marks new in it are lower-cased and split into words by the Rust core only. Every
   character of Unicode 17 is treated alike (compared one by one on 2026-12-24).
10. **Processes are read from the system itself**, not from `ps` and `tasklist`: their list, their
    command lines and their resident memory. A leftover worker is killed only while its id still belongs
    to the process that was found: Windows and Linux hold a handle of it. Before Linux 6.9 a process
    group can only be signalled by its number, so a tiny gap between the last look and the signal stays.
11. **Ctrl+C in the console of the server reaches the server alone on Windows.** Its children share the console,
    as Node's do, but in process groups of their own, which ignore it, so the server stops its jobs in order. In
    Node every worker and plugin host gets it too and ends at once. A process without a console starts
    children without a window; Node makes a hidden window for them.
12. **A plugin learns of every call that nobody waits for any more** (`$/cancel`), whatever ended the
    wait. Node tells it only when an ordinary call runs out of time. No plugin has to react.
13. **Reading the configuration and stored files.** The texts of errors differ where Node passes on the
    words of its libraries: the position in broken JSON, the reason of a file that cannot be read (Rust
    names the kind of error). The configuration was YAML in Node and is `fdash.toml` since 2026-12-26 (ADR-0018
    amendment). A whole number of the configuration above 4,294,967,295 counts as that number.
14. **A failure of the database or of the rendition cache's index is a value** (`IO_ERROR`) where Node throws. The
    database has a thread of its own, so a slow query does not hold up requests.
15. **A begun call into plugin code and a begun render run to their end** in tasks of their own, although the request
    that asked was dropped, because Rust would otherwise stop them half way. A render that several
    requests share is dropped before its turn only when all of them are gone; in Node the first one
    decides.
16. **The HTTP requests of plugins** (`http.fetch`) name `fdash` as their user agent and carry none of the
    other headers Node's `fetch` adds by itself (`accept-language`, `sec-fetch-mode`, `connection: close` with
    HEAD, `cache-control` and `pragma` with a condition such as `if-none-match`). The headers a plugin gives
    itself are ignored, refused or changed exactly as `fetch` does. An answer that came
    compressed is handed over without `content-encoding` and `content-length`, which no longer fit it.
17. **A job that runs plugins has a small async runtime in its worker**, on one thread of its own. It has the
    links to the sandboxes, the time limits of their calls and the mounted archives, which are the same code as in
    the server. The threads of the job stay blocking and wait for it. Other jobs start none. Reason: a second,
    blocking form of the plugin protocol would be about as large as the first.
18. **The end of the server has a limit.** Requests that still run get 5 seconds, then they are cut off; Node
    waits for them, for a large download as long as it takes.
19. **The link to a child is its stdin and stdout** in frames of our own (ADR-0014, amendment of 2026-12-24), not Node's
    IPC channel and two more pipes. A child that writes anything else into it is ended with a protocol
    error. What a worker or a plugin prints goes to the stderr of the server; in Node it goes to its stdout or stderr as
    printed. At most 100 streamed answers of a plugin process are read at a time, a plugin process that goes on without its
    link is killed after 2 s, a job over 64 MiB fails before it starts, and a child for which 256 MiB of unread streams
    and unhandled messages are kept is not read further, and is ended when none of it is handled for 10 s. One message
    whose values are estimated at more than 256 MiB ends it at once as too large. The Node core has none of these limits.
20. **On Windows a file that another program holds for a moment is replaced once it is free.** A rename that
    may replace is tried again for about 1.3 s after a sharing violation. In a root Node fails at once.
21. **Setting the system's clock changes no wait or limit inside a process.** The `Clock` port has a second reading,
    `elapsed`, that nobody sets: for the restart of a crashed plugin and its count of failures, idle plugins and mounts,
    unanswered forms, pending plans, idempotency keys, stalled uploads, downloads nobody fetched, progress messages and the
    time for child counts. In Node all of them go by the wall clock: set back by an hour, it keeps a crashed plugin
    waiting for an hour; set forward, it fails a running upload. Times that are stored, signed or shown stay on the wall
    clock in both (retention of jobs, drafts, staged packages, links to files, the cache of renditions).
22. **Logging never ends a job, but a flood loses lines.** The coordinator stores the waiting lines of a job together.
    When more than 500 wait it drops the oldest, and one line says how many; a job keeps its newest 1,000 anyway. The
    server's own log gets the lines from the coordinator too, so it misses the same ones. Node stores each line by
    itself, keeps all that wait in memory, and at a restart drops those not stored yet; here they are stored.
23. **A failed plugin task or command says how its plugin broke the protocol**, also when it did not read what it was
    told. A plan that is too large for a message (point 19) says so, and to select fewer items: 50,000 moves with names
    of 39 characters pass between folders six deep and not between folders eight deep, whatever the plugin is written
    in. The plugin is ended for it and starts again. Node passes that plan.
24. **A new folder does not go into the one a killed job moved.** A worker renames a folder as a whole and is
    killed before it says so; the user makes a new folder under the old name; the job is resumed or retried.
    Rust recognises the moved folder by its creation time, leaves the new one with a warning, and keeps it from a
    later delete of the plan. Where it cannot tell the two apart it leaves both; one case with several attempts
    stays open (docs/architecture/file-jobs.md, "A folder renamed as a whole" and "Still open"). Node, run through the same cases in memory on
    2026-12-24: where the rename changed the number of the folder (FAT), the new folder goes into the moved one. A
    file of the same name replaces the moved one with `overwrite` and `overwriteIfNewer`, so the original is
    lost and the job reports success; with `skip` it stays and with `rename` it gets a number. Also, where the number was
    kept and the folder was one inside a merged folder, Node ends the job with `IO_ERROR` (`notEmpty`) when it
    removes the folder around the new one, without a loss; Rust leaves that folder and goes on. (When the rename was
    reported before the job was killed, Rust ends with that error too.) The Node core
    is not changed, because it is to be removed.
25. **WebAssembly plugins run in wasmtime** (ADR-0042), in a process of the server's own executable, not in Node. They
    are compiled once per start of the server in a further process, so a job may wait for that before it starts, and it
    fails when its plugin does not compile. The first call may wait for the compiler too, up to five minutes that do not
    count against the time limit of the call. `plugins.maxWasmMegabytes` limits the memory of a plugin. One that passes
    more than 64 MB in calls that wait, or is more than 64 MiB of messages ahead of the core, is ended as crashed.
    `$/cancel` ends what the cancelled call asks the core at that moment, or else its next request; Node ends neither.
    A text with half a surrogate pair is refused as invalid instead of being changed.
26. **Only the last of a plugin's overlapping activations starts a host**, and none does when the plugin was stopped
    meanwhile. In Node both would, and the first would run until the server ends.
27. **The missing folder of a root is `IO_ERROR` with the reason `rootMissing`**, not `NOT_FOUND`: an unmounted disk is no
    removed file, and the clean-up of partial files tries again later (ADR-0044).
28. **The free-space check asks the folder that gets the bytes**, or the nearest one above it that is there, not the root:
    another disk may be mounted inside a root. Node asks the root.
29. **Whether a move between two roots is a rename is decided by the folders of the two items**, the nearest ones that are
    there, not by the roots. Node compares the roots, so it copies between `/` and a home folder on a disk of its own, and
    it tries a rename first where another disk is mounted inside one of the roots.
30. **A folder of an unpacked archive whose name the target cannot store is asked about** like a file: it is skipped with
    all that is in it, or gets the suggested name. Node ends the job with `INVALID_NAME` there, after writing what
    came before, and at each retry. A folder that meets a file follows the conflict policy, as a copied one does; Node
    ends the job with `ALREADY_EXISTS`.
31. **What a plugin operation read stays when it skipped anything**, also in a first attempt: a later delete of the same
    plan is skipped with a warning. Node deletes the archive although a file of it was left out, and the originals
    although their archive was not written because its name was taken.
32. **A file whose rendition ended its plugin's process is not tried again until the server restarts**, in any size:
    the plugin crashed, or was stopped for giving no answer in time, after it had begun to read the file. The file counts
    as one without a rendition (`failed`, `UNSUPPORTED`) until it changes or the plugin gets another version. Node tries
    it again each time it is asked for, and the third time within ten minutes disables the plugin. Three such files still
    do that in both.
33. **A file that is replaced after it was opened is read to its end from the open handle**: the answer is the file that was
    looked at. Node opened a file again for its content and refused it with `IO_ERROR` and the reason `changed` when another
    one stood under the name by then.

## Alternatives considered

- **Asynchronous file calls in the worker** (`tokio::fs`): each call goes to a thread and back, the
  cost ADR-0039 removed from Node.
- **io_uring:** Linux only, often blocked in containers, and a second implementation of every call.
- **Translating Node's path check** (`realpath`, compare, use): simpler, but keeps the race and makes
  more calls for each file.
- **A separate worker executable:** a smaller file, but two programs of nearly the same code; one
  executable's pages are shared by all its processes.

## Consequences

- Shared black-box tests cannot tell the cores apart except for points 2, 4, 20, 22 and 27 to 31 and 33, which have their own
  tests.
- Points 3 and 4 are stronger than in Node; point 7 is work the Rust core does not do. The comparison
  names all three.
- A new difference is added here in the same commit that makes it.
