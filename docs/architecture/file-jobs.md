# File jobs

How the worker's executor (`packages/job-runtime/src/executor`) copies, moves, renames and resumes
without losing a file. The rules below are behaviour, pinned by the tests named at the end, and
hold for any core that replaces this one.

## One item, several paths

Overlapping roots, bind mounts and links give one item several paths, so paths never decide whether
two items are the same.

- `VfsProvider.stat` fills `Entry.identity` (local disks: device and inode, read as bigint, because
  a Windows file id does not fit a double). It is never sent to a client, and a listing does not
  carry it. It is absent where the storage has none (mounted archives, a filesystem without inodes);
  the paths decide then.
- `RootRegistry.sameEntry(a, b)` tells one directory entry from two hard links of one file, which
  share an identity (`vfs/entry-relation.ts`: same folder and name, the number of links, and an
  exact listing when only the case differs).
- **Onto itself.** `ConflictResolver.decide` answers `CYCLE` when the existing target is the source
  itself, with every conflict policy and before the user is asked. Only a rename or move inside one
  folder to another case of the name goes on.
- **Into itself.** Before anything is created, a folder is compared with the target's parent and all
  folders above it (`VfsProvider.folderLineage`, links resolved), and every folder of its tree with
  the target's parent and an existing target folder, which also finds a target mounted from inside
  the source (`into-itself.ts`, `scanner.ts`): `CYCLE`. A move on one device is not scanned; the
  rename or, when it has to copy after all, the scan before that copy refuses it.
- **Last check.** A moved source is removed only after it was looked at again: `CYCLE` when it is the
  copy itself, `IO_ERROR` with reason `sourceChanged` when its size or time changed since the copy
  began, `verifyFailed` when the copy differs. The source stays in each case.
- Moving a hard link onto another one of the same file (with overwrite) leaves the file under the
  target name only.

## Steps are recorded before they begin

A step has one of three recorded states (`job_steps`, schema version 7): `started`, `done`, `skipped`.
Before it changes anything, the worker sends the step's target and an intent (domain `StepIntent`:
kind, size, time and identity of the source, and `lookalike` when the target already held an item
like it) as `stepsIntended`, and waits for `intentsRecorded`, sent when SQLite has it.

A resumed job reads the recorded steps first (`remainingOf`):

| Recorded  | Found                                | Result                                                    |
| --------- | ------------------------------------ | --------------------------------------------------------- |
| `done`    | not looked at                        | done                                                      |
| `skipped` | not looked at                        | skipped again and counted; the folder around it stays     |
| `started` | source gone, target proves the step  | done                                                      |
| `started` | source gone, target proves nothing   | `NOT_FOUND`: the file was lost for another reason         |
| `started` | copy at the target, source unchanged | a copy is done; a move verifies and removes the source    |
| `started` | folder at the target                 | its contents go into it, also when it has a numbered name |
| `started` | anything else                        | decided and done afresh                                   |
| nothing   | source gone                          | `NOT_FOUND`                                               |

The target proves a step when it has the source's identity while the source is gone (a rename), or
its kind, size and time (within 2 s, for FAT) unless `lookalike` was recorded. When nothing can be
proved the job fails or repeats the step; it never reports success by a guess. A retry
(`RetryJob`) leaves an operation out by the same evidence.

A folder of a whole operation is recorded as `emptied` before its source folder is removed, and as
`done` after it. Steps of a folder that was moved with one rename are that one step.

A controlled restart and a shutdown (`docker stop`) ask each worker to stop first
(`WorkerHandle.stop`, at most 2 s, then SIGKILL) and store the steps it still reports.

## Groups of steps

`StepWindow` runs files and links in groups of at most 64 steps or 8 MiB: one intent message and one
SQLite transaction, then the steps in order, then one `VfsProvider.sync` of the copies of moved
files (file contents at the same time, then each folder once), then the checks and removals of their
sources. Whatever else touches files (a folder, another kind of operation, a question, a free
numbered name) runs the waiting steps first, and so does an item whose path one of them changes. A
failure or a cancellation stops the group, but files already copied are still finished.

Copies are not synced: their source stays. A sync the filesystem does not offer counts as done.

A link that replaces something is made under the partial name and renamed over it, like a file. A
write whose storage reports an error only when the file is closed fails.

## Tests

`packages/job-runtime/src/executor/`: `overlapping-roots`, `resumed-plan`, `step-order`;
`packages/adapters-node/src/vfs/overlapping-roots.test.ts`; with real workers
`apps/server/src/jobs/`: `overlapping-roots.process`, `job-resume.process`, and
`apps/server/src/composition/start-core.process.test.ts`.
