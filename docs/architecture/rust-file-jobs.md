# Files and job workers of the Rust core

Part of the [architecture overview](../architecture.md). The Rust core (ADR-0040,
[plan](../progress/rust-plan.md)) follows the same rules as Node ([file jobs](file-jobs.md)); this page
says where they are and what differs.

- **`fdash-os`, `src/fs/`** has the calls of the system, the same types for Linux and Windows. A `Root` is
  opened by path; from there a `Folder` is reached by names (`openat2` with `RESOLVE_BENEATH`, on Windows
  calls relative to an open folder), and its items by their own name, never through a link.
- **`fdash-adapters`, `src/vfs/`** has `LocalVfs`, a root that blocks. The server uses it through
  `PooledVfs` (at most 16 calls of a root at once, each on a thread), a job directly.
- **`fdash-job-runtime`, `src/executor/`** runs a plan. `remaining_of` (`resumed_step.rs`) is the one place that
  decides what is left of a step an earlier attempt began, `ended_before` (`earlier_attempts.rs`) the one
  that accepts a step as ended. A resumed or retried job (`ExecutionInput::continues`) first looks at its
  finished steps again (`done_steps.rs`), follows what later steps did with them (`later_changes.rs`) and
  keeps the sources that may be the last of their kind (`kept_sources.rs`).
- **`fdash-job-runtime`, `src/worker_runtime/`** has the threads of a worker: one reads the link, one runs the
  job, one sends heartbeats.

## Open folders instead of paths

Node checks a path again after a change, because a folder on the way could have been replaced by a link
meanwhile. Rust keeps the folder open for the whole call and works in it, so that cannot happen, and those
checks are gone. For the same reason a file that is replaced while it is read is read to its end as it was.

No call holds a folder open for the next one: a disk mounted meanwhile is used at once. `remove_tree` keeps at
most 32 folders open and knows the others again by their device and inode, so a deep tree does not need
as many open files as it has levels.

## A target that another program holds

On Windows a program (a virus scanner, an editor) can have a file open and refuse that it is replaced. Every
rename in a root and between roots goes through `Located::rename`, for copies, moves and uploads. One that may
replace is tried again after a sharing violation, for about 1.3 s (`retry_while_held`); then the error is
told and the old file is as it was. A rename that may not replace is never repeated.

Error 5 (access denied) is told at once: a read-only file and a missing permission last. Windows also gave it, about
once in tens of thousands of quick overwrites of a new file on NTFS, while it named only `System` as a user
of the target. That lasted for over 20 seconds, so waiting is no cure. The cause in Windows is not known. This is a known
limit: the step fails with `PERMISSION_DENIED` and the old file stays as it was (OQ-18).

## A disk that hangs or sleeps

A job's file calls block its thread, not the heartbeat. `FileCallWatch` marks where each call begins and ends;
the heartbeat stops when it finds one call still running that ran at its last look, and the supervisor then
kills the worker as in Node. The call that may have to wake a disk (`AwakeDisk`, the same rule as in Node) is
not marked. Of a large file only the first 256 KiB are. The process tests make such disks with the cargo feature
`disk-faults` ([testing](../testing.md)), which no other build has.

## Messages before the disk changes

A thread writes the messages of a link, so one that was sent may still wait when the worker is killed. The
partial file a step is about to make and the steps about to begin are different: `Outbox::send`
(`comes_before_the_disk`) returns only when they are in the pipe, where they outlive the worker. The job's
own thread then writes what waits (`MessageQueue`), which is faster than waking the other one.

A cancel ends every wait for the server except one: the group whose files are already copied still records
that (`WhenCancelled::WaitOn`) before its sources go. That wait ends with the answer or with the link.

## Plugin outputs

A plugin writes an output in pieces, so it is not known before its end whether a file already at the target
holds the same. `NewOutput` writes it under its partial name and compares then. The time of an output that
names none is taken once, for its record and for the file.

## Limits

The job's thread has a stack of 64 MiB, because the executor goes down a tree by recursion.
`raise_open_file_limit` lets a process open as many files as the system allows, which Node does itself.
