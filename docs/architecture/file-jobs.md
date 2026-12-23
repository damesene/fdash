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
- **Two views with different numbers.** An overlay or pooled mount and its member folder, or a share
  mounted twice, show one item with two identities, and some filesystems have none. So identities
  prove that two items are one, never that they are two, and every copy (also inside a move) checks
  with a temporary file (`FolderViews`): made in one folder and found by name in the other, it proves
  that they are one folder. Its name is new, so no cached lookup or listing hides it.
  - Files and links: when the partial file stands beside the target, before it is renamed, it is looked
    up in the source's folder. Found there, an equal name (also one that differs in case where the
    folder has one entry for both) is `CYCLE`, and the partial file is removed. One lookup per pair of
    folders is enough for new names; a file that replaces another is always checked, because a pool may
    put each new file on another disk. No file is moved to a name it would lose.
  - Folders: a marker file in the target folder (or, before that exists, its parent) is looked up in
    every folder of the scan, before anything is made, and again in every folder walked while the
    contents go there. When an earlier operation makes the parent, the operation scans when it runs.
  - A target folder that cannot be written (`PERMISSION_DENIED`, `ROOT_READ_ONLY`) gets no marker and
    no new items. The merge goes on, and the first folders below it that source and target both have
    and that accept a marker get one, so every folder written into is covered (`FolderMarkers`). If
    none accepts one, nothing can be written; a merge that skips everything succeeds, and a move then
    removes no source folder but fails with the refusal, because nothing shows that it is another one.
  - A resumed move probes the same way before it removes the source of a copy made earlier.
  - While the job waits for an answer no marker stands in the target; it comes back under a new name.
  - Markers are named and announced as partial files, so a killed worker's are cleaned up like them.
  - With such views the conflict policy is applied first: `ask` asks, `skip` skips.
  - A pool that creates new files on another disk than the member that is the other root hides the
    marker: nothing is lost then, but a move can fail with `NOT_FOUND` after the pool replaced the
    member's file with the copy, or put a folder into itself once.
- **Last check.** A moved source is removed only after it was looked at again: `CYCLE` when it is the
  copy itself, `IO_ERROR` with reason `sourceChanged` when its size or time changed since the copy
  began, `verifyFailed` when the copy differs. The source stays in each case.
- Moving a hard link onto another one of the same file (with overwrite) leaves the file under the
  target name only.

## Steps are recorded before they begin

A step has one of three recorded states (`job_steps`, schema version 7): `started`, `done`, `skipped`.
Before it changes anything, the worker sends the step's target and an intent (domain `StepIntent`:
kind, size, time, identity and creation time of the source, and `lookalike` when the target already held an item
like it) as `stepsIntended`, and waits for `intentsRecorded`, sent when SQLite has it. Steps that ended
go out before new intents, on the same ordered channel, so what a step did is stored before a later
one uses its names again (`one` renamed to `three`, then `two` to `one`). A delete after another kind
of step is recorded the same way, because it may remove that step's result.

A resumed job reads the recorded steps first (`remainingOf`):

| Recorded  | Found                                                       | Result                                                    |
| --------- | ----------------------------------------------------------- | --------------------------------------------------------- |
| `done`    | not looked at                                               | done                                                      |
| `skipped` | not looked at                                               | skipped again and counted; the folder around it stays     |
| `started` | source gone, target proves the step                         | done                                                      |
| `started` | source gone, target proves nothing                          | `NOT_FOUND`: the file was lost for another reason         |
| `started` | copy at the target, source unchanged                        | a copy is done; a move verifies and removes the source    |
| `started` | folder at the target                                        | its contents go into it, also when it has a numbered name |
| `started` | another item at the source, the source itself at the target | done; a later step may have put the other one there       |
| `started` | the folder itself at the target (another case of its name)  | renamed afresh                                            |
| `started` | anything else                                               | decided and done afresh                                   |
| nothing   | source gone                                                 | `NOT_FOUND`                                               |

The target proves a step when it is the source itself while the source is gone (a rename), or has its
kind, size and time (within 2 s, for FAT) unless `lookalike` was recorded. An equal identity alone does
not make it the source, because ext4 and others give the number of a deleted file to the next new one:
the creation time (`Entry.born`) must be equal too, which also proves a file renamed and edited later.
Where one of the two is not known, kind, size and time must be equal instead. A creation time is known
only when it is neither 0 nor the change time, which Node reports where a filesystem keeps none. For the lookalikes of a
group a second record, `copied`, is made after the sync and before the sources go; with it the copy
counts again. A rename over a lookalike on a filesystem without identities stays unproven. When nothing can be
proved the job fails or repeats the step; it never reports success by a guess (a renamed and
then edited file without a known creation time is such a failure). A retry
(`RetryJob`) leaves an operation out by the same evidence, and one recorded as `done` also when its
source's path holds an item again.

Moves that a version before schema 7 left half finished have no such records: resumed, they still fail
with `NOT_FOUND` when a file was moved but not reported. The file is at its target; start the rest again.

A folder of a whole operation is recorded as `emptied` before its source folder is removed, and as
`done` after it. Steps of a folder that was moved with one rename are that one step.

A controlled restart and a shutdown (`docker stop`) ask each worker to stop first
(`WorkerHandle.stop`, at most 2 s, then SIGKILL) and store the steps it still reports.

## Groups of steps

`StepWindow` runs files and links in groups of at most 64 steps or 8 MiB: one intent message and one
SQLite transaction, then the steps in order, then one `VfsProvider.sync` of the copies of moved
files (file contents at the same time, then each folder once), then the checks and removals of their
sources. Whatever else touches files (a folder, another kind of operation, a question, a free
numbered name) runs the waiting steps first, and so does an item whose source or final target (after
name rules) has the same name as one of theirs, in any folder: links and overlapping roots give one
folder several paths.

A failure or a cancellation stops the group, but files already copied are still finished, checksums
included, so none stays in two places. Only a file above 8 MiB is not checksummed after a
cancellation, because the user would wait for it: its complete copy and its source both stay.

Copies are not synced: their source stays. A sync the filesystem does not offer counts as done.

A link that replaces something is made under the partial name and renamed over it, like a file. A
write whose storage reports an error only when the file is closed fails.

## Tests

`packages/job-runtime/src/executor/`: `overlapping-roots`, `folder-views`, `meeting-names`,
`resumed-plan`, `step-order`, and `killed-plan`, which kills the worker before and after every single
change of 13 plans, resumes (also after a second kill) and expects the files of an undisturbed run;
`packages/adapters-node/src/vfs/overlapping-roots.test.ts`; with real workers
`apps/server/src/jobs/`: `overlapping-roots.process`, `job-resume.process`, and
`apps/server/src/composition/start-core.process.test.ts`.
