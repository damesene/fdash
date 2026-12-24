# ADR-0039: The job worker calls local filesystems synchronously

- **Status:** Accepted (owner 2026-12-23)
- **Date:** 2026-12-23

## Context

Jobs on many small files are limited by the number of filesystem calls, not by the disk. Copying one
small file safely takes dozens of calls (path checks, the partial file, its checks and the rename,
docs/architecture/file-jobs.md), and Node hands each of them to a thread and back, which takes many
times longer than the call itself when the answer is in the cache.

"No synchronous calls" protects processes that serve several things at once. A job worker is a process
of its own that serves one job (ADR-0002) and that the supervisor can kill at any time. What it still
owes is a heartbeat, progress and the reaction to a cancel.

## Decision

- All calls of `LocalVfsProvider` except the child counts of a listing (`child-counts.ts`, always
  asynchronous; jobs list without them) go through one interface, `FsCalls` (`adapters-node/src/vfs/`). It
  has two implementations: `ASYNC_FS` and `SynchronousFs`. The composition chooses; no other code
  knows which one it has.
- Only `apps/worker` chooses `SynchronousFs`. The server, the desktop core process and the plugin
  hosts stay asynchronous. ESLint exempts the one file `synchronous-fs.ts`, and
  `tooling/architecture/src/synchronous-calls.test.ts` proves that the rule fails anywhere else and
  that nothing but the worker uses it.
- **Turns.** Before a call the event loop runs once when the calls since the last turn took 10 ms.
  Heartbeats, progress, IPC and a cancel go on.
- **Data.** Only the first 256 KiB of a file are read or written synchronously. The data of larger
  files stays asynchronous and can be cancelled between chunks. Every `fsync` stays asynchronous: it
  waits for the disk itself, and a group of files is written faster when all are asked at once.
- **Slow disks.** Each root's calls are timed in windows of 64. A call of 1 ms or more is one point,
  one of 100 ms or more is eight; 16 points switch the root to asynchronous calls for the rest of the
  job, with a line in the log. 1 ms, because the hand-off to a thread costs about 0.1 ms: beyond it a
  synchronous call saves less than a tenth, and asynchronous listings can run in parallel. 100 ms,
  because a user notices such a delay of a cancel. One long call alone, as when a disk wakes up or
  writes out its cache, does not switch.
- **Sleeping disks.** Waking a disk takes longer than a supervisor waits for a heartbeat, and the system
  answers from its memory while the disk sleeps, so one answer proves little. A call is made
  synchronously only when one of the same kind was answered within the last 5 seconds: a listing,
  metadata and reading in the same folder; creating, renaming or removing, and writing anywhere on the
  root, because the lookup before each change has read the folder. Any other call goes to a thread, and
  no other call on the root begins meanwhile. 5 seconds, because that is the shortest standby time of a
  disk (`hdparm -S 1`; a NAS usually waits minutes). The first listing of a folder takes its proof for
  metadata back: the names may be in memory without the items. A folder the job makes is proven. A call
  that failed counts as answered, because most look for a free name.
- **Off switch.** `jobs.synchronousFileCalls: false` (default `true`) makes no synchronous call at
  all. The server sends it to each worker (`start`, worker protocol 11).
- **Hung disks.** A synchronous call that never returns stops the heartbeat. After
  `jobs.heartbeatTimeoutSeconds` the supervisor kills the worker, the job fails with
  `WORKER_UNRESPONSIVE` and can be retried. The retry ends a move whose copy was made only after it
  compared the contents of both files (docs/architecture/file-jobs.md). The server then removes the partial files asynchronously
  and waits at most 10 seconds for it, so the job ends although the disk still hangs; what is left
  then is recorded and removed at the next start.
  A kernel may keep even a killed process until its call returns (Linux "D" state; seen with a stopped
  FUSE daemon that had already taken the request). The job then stays running until the disk answers
  and fails at that moment. Ending it earlier would let a retry run beside a call that can still
  change the target.

## Alternatives considered

- **Only fewer calls.** Done as well, and kept for both modes, but the hand-off of the remaining
  calls still dominates.
- **More threads or more files at once.** The hand-off costs CPU time, which this does not lower.
- **Synchronous calls in every process.** One slow disk would stop the server for everybody.
- **Several calls in one native function.** A native addon for each platform; the Rust core
  (ADR-0021) is the place for it.

## Consequences

Measured with the executor alone in one process, 10,000 files of 1 KiB, medians of three alternating
rounds, wall / CPU seconds. "Move" is between two roots with a sync of each group. Linux is a
container in WSL 2 on the same Windows machine; handing a call to a thread is expensive there, so
native Linux may gain less.

| Job             | Before      | Fewer calls | Fewer calls, synchronous |
| --------------- | ----------- | ----------- | ------------------------ |
| Linux, copy     | 47.2 / 50.5 | 30.0 / 29.7 | 1.4 / 1.5                |
| Linux, delete   | 15.0 / 15.0 | 6.0 / 6.2   | 0.3 / 0.4                |
| Linux, move     | 72.7 / 62.6 | 60.6 / 45.1 | 17.0 / 4.1               |
| Windows, copy   | 29.3 / 33.2 | 19.4 / 19.2 | 11.7 / 11.6              |
| Windows, delete | 8.7 / 8.9   | 4.3 / 4.6   | 2.9 / 3.0                |
| Windows, move   | 53.3 / 46.0 | 40.0 / 30.0 | 28.7 / 18.5              |

Over the whole core in the same container (`pnpm bench:core --runtime tsc`, 10,000 files, median of
three) both steps together took a copy from 44.4 s to 3.4 s and a delete from 14.4 s to 0.6 s.

- A call that is waiting cannot be cancelled or show progress. On a slow disk that lasts until the
  switch; on a hung one until the worker is killed.
- A disk that needs longer than `heartbeatTimeoutSeconds` (15 by default) to wake up still gets its
  worker killed when a synchronous call is the one that wakes it. That happens when the
  system answered calls of the same kind in the same folder from memory less than 5 seconds before. The
  remedy is a longer timeout or the off switch; the job can be retried.
- A disk that never answers the call that was to wake it leaves the job waiting with heartbeats, as
  without synchronous calls. It can be cancelled.
- The rule for sleeping disks costs little for each file and up to about 0.6 ms for each folder.
  Medians of three rounds or more, 10,000 files of 1 KiB, before and after, wall / CPU seconds:

  | Job                               | Linux                    | Windows                  |
  | --------------------------------- | ------------------------ | ------------------------ |
  | copy, one folder                  | 1.47 / 1.62, 1.64 / 1.80 | 11.4 / 11.3, 11.8 / 11.8 |
  | copy, 1,000 folders of 10 files   | 1.83 / 1.99, 2.38 / 2.55 | 13.0 / 13.0, 13.7 / 13.8 |
  | delete, one folder                | 0.32 / 0.36, 0.35 / 0.38 | 2.2 / 2.2, 2.4 / 2.4     |
  | delete, 1,000 folders of 10 files | 0.48 / 0.53, 0.65 / 0.70 | 3.0 / 3.0, 3.2 / 3.3     |
- A new filesystem call is added to `FsCalls` and both implementations; the shared suites run in both
  modes (`test-support/file-calls.ts`).
