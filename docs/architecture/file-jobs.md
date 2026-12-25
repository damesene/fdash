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

A step has one of three recorded states (`job_steps`, schema version 8): `started`, `done`, `skipped`.
Before it changes anything, the worker sends the step's target and an intent (domain `StepIntent`:
kind, size, time, identity and creation time of the source, and `lookalike` when the target already held an item
like it) as `stepsIntended`, and waits for `intentsRecorded`, sent when SQLite has it. Steps that ended
go out before new intents, on the same ordered channel, so what a step did is stored before a later
one uses its names again (`one` renamed to `three`, then `two` to `one`). A delete after another kind
of step is recorded the same way, because it may remove that step's result; deletes before it that
recorded nothing (a missing item) do not change that.

A resumed job reads the recorded steps first (`remainingOf`):

| Recorded  | Found                                                       | Result                                                    |
| --------- | ----------------------------------------------------------- | --------------------------------------------------------- |
| `done`    | see "Finished steps are looked at again"                    | done, or made again                                       |
| `skipped` | not looked at                                               | skipped again and counted; the folder around it stays     |
| `started` | source gone, target proves the step                         | done                                                      |
| `started` | source gone, target proves nothing                          | `NOT_FOUND`: the file was lost for another reason         |
| `started` | source unchanged, the same contents at the target           | a copy is done; a move removes the source                 |
| `started` | folder at the target (see "A folder renamed as a whole")    | its contents go into it, also when it has a numbered name |
| `started` | another item at the source, the source itself at the target | done; the new item stays, with a warning                  |
| `started` | a move: another item at the source, its copy at the target  | done; the new item stays, with a warning                  |
| `started` | the folder itself at the target (another case of its name)  | renamed afresh                                            |
| `started` | another item at the source, any other item at the target    | nothing is touched; both stay, with a warning             |
| `started` | anything else                                               | decided and done afresh                                   |
| nothing   | source gone                                                 | `NOT_FOUND`                                               |

The target proves a step when it is the source itself while the source is gone (a rename), or has its
kind, size and time (within 2 s, for FAT) unless `lookalike` was recorded. An equal identity alone does
not make it the source, because ext4 and others give the number of a deleted file to the next new one:
the creation time (`Entry.born`) must be equal too, which also proves a file renamed and edited later.
Where one of the two is not known, kind, size and time must be equal instead. For the lookalikes of a
group, and where the mark is `weak` (below), a second record, `copied`, is made after the sync and
before the sources go; with it the copy counts again. It is sent and waited for after a cancel too, because the sources of that group still go. A
rename over a lookalike on a filesystem without identities stays unproven. When nothing can be
proved the job fails or repeats the step; it never reports success by a guess (a renamed and
then edited file without a known creation time is such a failure).

**Creation times.** Node reports 0 or the change time where a filesystem keeps no creation time. 0 is
no `born`; a value equal to the change time is kept as `bornUncertain`, because a file written at once
has it too, with a real creation time. One certain value shows that the filesystem keeps creation times,
so two different ones mean two items (`mayBeOtherItem`). Two uncertain, different ones leave it open:
the item was changed, or it is a new one that got the number (ext4 gives it to the next file). Only an
item that is certainly the recorded one (`isMarkedItem`: equal creation times) and was changed is moved
again over its copy. In every other case a changed source stays where it is, with a warning, whatever
the target holds: that may be all that is left of the recorded item, also when it does not look like
the copy (the user edited it, or it is an unproven lookalike). The same holds when the source was
replaced before anything was copied, because the record cannot tell the two apart. A source with the
recorded size and time is compared by contents, as below, and moved without a warning.

**Creation times that repeat.** A new file under the old name can have the number and the creation time
of the item that was moved away. Taken for that item, changed since, it would be moved over the copy with
the policy `overwrite` or `overwriteIfNewer`, and the contents of the original would be lost. This happens in two cases:

- both items were made within one step of the filesystem's clock (some milliseconds on Linux);
- on FAT, Windows gives a new file the creation time of the one that had its name up to 15 s before
  ("tunneling"), and the number of a file is, as far as we know, its place in the folder, which the new one could get.

So the record says whether number and creation time prove anything (`StepIntent.weak`, `mayRepeat`). They do
not when the item was created less than 2 s before the record or in the future, or when its creation time is
a whole number of 10 ms. FAT and exFAT keep creation times at that precision, so every file there is `weak`;
Node cannot tell the filesystem on Windows, and this needs no name of it. Elsewhere a time that round is
rare, or was set by a program that unpacked the file. With a `weak` mark, a source that was changed is left
alone, with the warning, when the marked item may have gone to the target (`mayHaveGone`): its copy was
recorded as made (`copied`), or the item at the target has its creation time and that is a whole number of
10 ms, because a rename on FAT keeps the time and changes the number. Elsewhere a rename keeps the number,
and an equal creation time at the target only means that the user put a file there within one step of the
clock: the conflict policy decides about it as usual. An untouched source has the contents of the copy and
is finished without a warning, also when the target did not keep the time of the file. The price: a source that the user really edited in the moment between the
copy and its removal stays too, next to its older copy. The mark costs one more record per group of `weak`
files, and no comparison that was not made before.

**A folder renamed as a whole.** On FAT and exFAT a folder gets another number from the rename on Windows,
on Linux FAT32 when the volume is mounted again. So the number does not show that it is at the target. A new
folder under the old name was taken for one whose contents still have to go: its files went into the moved
folder and replaced those of the same name with the policy `overwrite` or `overwriteIfNewer`. The Node core
still does this (ADR-0040, 22). The Rust core asks the creation time, which goes along
(`remaining_of_folder`), after a rename that was begun and not reported:

| At the target                      | At the source                              | Result                                                     |
| ---------------------------------- | ------------------------------------------ | ---------------------------------------------------------- |
| the recorded creation time         | certainly another one                      | done; the new folder stays, with a warning                 |
| not the recorded creation time     | the recorded number and creation time      | the rename did not happen; the contents go into the target |
| anything else, or nothing is known | for example the same creation time on both | both folders stay as they are, with a warning              |

A copy renames no folder, so its contents go on into the target. The last row does not hold once a step below
the folder was recorded: then its contents went one by one, because the filesystem refuses to rename it (a
layered one does so for a folder of a lower layer, and may change its number and creation time when the first
item leaves). The devices of the two are not asked, because one that cannot be read at that moment would count
as another.

What stays under the old name after a rename that was not reported is kept from a later delete of the same plan.
The warning names both places and asks the user to compare the two and to move the one that stayed again if it is
still needed.

The price is a folder left behind with the warning although it is the job's own, when it cannot be told from a
new one. Nothing is lost then. It takes a folder at the target that the job did not get there by the rename
(one the user made, or one with a number that the job made on another device), and a filesystem without numbers
or creation times, or FAT32 on Linux that was mounted again since. On any filesystem it also happens when the same
plan makes a new folder under the old name and the job is killed before the end of the rename was sent. And only a
rename that was not reported is looked at: when it was, and the job was killed later, a new folder inside a merged
one still ends the job with an error, because the folder around it is not empty, and a later delete of the plan
takes a new item under the old name with it, as in a run without a stop.

**Measured on FAT32 and exFAT on Windows** (2026-12-24, the same USB stick of 8 GB on Windows 11, through Node's
`stat`). All creation times were whole numbers of 10 ms.

| What was done                                      | Creation time of the new item                 | Number of the new item | The renamed item itself                                      |
| -------------------------------------------------- | --------------------------------------------- | ---------------------- | ------------------------------------------------------------ |
| file deleted, a new one of its name                | the old one after 0 s and 5 s, not after 17 s | another                |                                                              |
| file renamed, a new one of its name                | the old one after 0 s and 5 s, not after 17 s | another                | keeps the creation time, not the number                      |
| folder renamed, a new one of its name              | its own after 0 s, 5 s and 17 s               | another                | keeps the creation time, not the number                      |
| the file in the renamed and the new folder         | its own after 0 s, 5 s and 17 s               | another                | keeps the creation time and the number                       |
| file renamed onto a name freed 0 s or 5 s before   |                                               |                        | gets the creation time of the former file and another number |
| folder renamed onto a name freed 0 s or 5 s before |                                               |                        | keeps the creation time, not the number                      |
| all of the above on exFAT                          | the same as on FAT32                          | the same as on FAT32   | the same as on FAT32                                         |

So on Windows a new file, and a file renamed onto a freed name, do get the creation time of the former one, and
folders did not. That a new file also gets the old number was not seen in any run; the rules above still allow
for it.

A moved file can therefore have neither its number nor its creation time, while a new file under its old name has
its creation time. The new file's number is then another one, so it is not taken for the item that was moved:
both files stay, with the warning, whatever the policy.

FAT32 on Linux (the same day, an image mounted with `vfat`, kernel 6.6) keeps the number of a renamed file or
folder while it is mounted, and no new item got an old creation time or number, at 0 s, 5 s or 17 s. A renamed
folder had another number after the image was mounted again, and its creation time stayed. So the number says no
more there once the machine was restarted. An item renamed onto a name that another one had a moment before keeps
its own number and creation time there, and on NTFS.

Not measured: exFAT on Linux.

Still open: a filesystem whose clock is more than 2 s behind the one of the server (a network share), for
files made just before the move. And a file on FAT or exFAT under Windows that was renamed onto a freed
name, if the new file under its old name got its number too: nothing would show then that the file was
moved, so the new one would be moved over it. That number was never seen. And a folder that several attempts
took, when it cannot be told from a new one: the first attempt recorded steps for some of its items, the
user removed the target, the second renamed the rest as a whole and was killed before it said so, and the
user made a new folder under the old name. The recorded steps then count as a sign that the contents went
one by one, so the new folder goes into the moved one by the conflict policy. Where the creation time tells
the two apart, as on NTFS, ext4, FAT32 and exFAT, this does not happen.

**While the source is still there, kind, size and time are never enough.** A file the user put at the
target meanwhile can have them too. So the contents are compared first, by checksum whatever
`verifyCrossDeviceMoveWithChecksum` says, and links by their target (`sameContents`). Equal: the step
is ended without copying again. Different: the item is not the job's copy but an existing one, the
source stays and the conflict policy decides afresh. A target that changes after the comparison is
compared again right before the source goes (`verifyFailed`): it, and the source, count as unchanged
only with the same identity, creation time, size and time (`isSameItem`), because a new file can get the
number of a deleted one. An edit in place within the same millisecond is not seen. A target that cannot
be read proves nothing, so the conflict policy decides; a source that cannot be read fails the step. A
`writeFile` step compares the target with the plan's content. This reads at most the files of the group
that was cut off, and an undisturbed run never does it. A source that is gone leaves nothing to compare
with and still counts by kind, size and time.

An output of a plugin operation that was begun and not reported is written again under its partial name
and compared with what the target holds (`PluginOutput`). Equal: done. Different, for example an archive
whose bytes depend on the time it was made: the conflict policy decides, so a later delete of the packed
files may be skipped as below.

Every `mtimeMs` of a local file comes from bigint stats through one function (`mtimeMsOf`), rounded
down, and is written with its counterpart (`utimesTime`). A listing, a lookup and an open file must
agree on it: Node's floating point stats round a time just below a millisecond up. On Windows, Node
reads times before 1970 as times after 2038; they are wrong there, but the same each time.

A retry (`RetryJob`) goes on like a resume, as a new job. It runs the whole plan of the failed job
under the same operation numbers, with a copy of all its recorded steps
(`JobRepository.copyRecordedSteps`, made before its worker can start) and the next `attempt`:

- A step recorded as `skipped` is never done again, nor is one recorded as `done` whose result is still
  what the job made or was used by a later step.
- What the failed job began is judged by the table above. A step that failed keeps its intent for this
  (schema version 8): a source that could not be removed is removed then.
- It keeps the conflict policy the user chose (brief 5.4, OQ-16). A file that was begun and cannot be proven
  is treated like any other whose name is taken: `ask` asks, `rename` takes a numbered name, `skip`
  leaves it at both places and counts it in the job's `result.itemsSkipped`.

### Finished steps are looked at again

Between two attempts the user may remove, move or edit what the first one made. So a resumed or retried
job checks its `done` steps once, before the scan (`checkDoneSteps`):

- A copy, a plugin's output, a folder or a written file that is gone is made again, if its source is
  still there. A copied folder is compared as a whole, so an item put into the source since is copied too.
- A copy or an output that is there but differs (kind, size, time, a link's target) is left alone, and its
  source is kept (see "A skipped item stays"). So is the source of a copy that a later step moved on when
  it is no longer there.
- When a result is gone and cannot be made again, because its source is gone too, what is left of the
  items it was made of is kept, followed back through the copies, those the plan deleted included, and forward through later moves
  (`copy a -> b; copy b -> c; delete a`, with `b` and `c` removed by the user, keeps `a`), and the job
  warns once per operation: "Made before, but gone now, and cannot be made again". An edit that
  keeps size and time does not show.
- Nothing is made again, and nothing kept, when a later recorded step of the job deleted or replaced the
  result, or took or replaced the source (`LaterChanges`).
- A move or a rename has no source left, a delete no result: they stay done.

A `done` step therefore keeps its target, and one without a source item (a plugin's output, a written
file) its intent too. The check uses the listings of the folders once more than eight items of one are
looked up (`FoundItems`), and only a continued job runs it. The server reads only the steps of whole
operations for a retry.

A folder of a whole operation is recorded as `emptied` before its source folder is removed, and as
`done` after it. Steps of a folder that was moved with one rename are that one step.
A folder that kept a skipped item ends as `done` too, because a later operation may take what stayed.

An item finished on disk whose record did not come through is, in three cases, numbered or asked about once more
in a resume and in a retry. Nothing is lost: the user sees a second copy with a number, or a question for a file
that was already done. It needs a kill between the change on disk and its record, so it affects at most the
group that was cut off (64 steps or 8 MiB):

| Case                                                                                          | `rename`                                                       | `ask`                                                | Seen                                                             |
| --------------------------------------------------------------------------------------------- | -------------------------------------------------------------- | ---------------------------------------------------- | ---------------------------------------------------------------- |
| The target does not keep the time a copy is given (possible on some network shares)           | A second copy: `a.txt` and `a (2).txt`, or `a (2)` and `a (3)` | Asked again; the answer `rename` makes a second copy | Run, copy and move, executors of both cores over files in memory |
| The target held another file of the same size and time, and the answer was `overwrite`        | Does not occur, the numbered name was free                     | Asked again                                          | Run, copy and move, executors of both cores over files in memory |
| An output of a plugin whose bytes differ each time, such as an archive with its creation time | A second output                                                | Asked again                                          | Only read in the code (`plugin-output.ts`), not run              |

The first two can be closed by comparing contents whatever the time says; that is planned for the Rust core
([remove-node-core.md](../progress/remove-node-core.md) "After the removal").

Other known limits, in which a resumed job ends otherwise than an undisturbed one, without losing content:

- A `mkdir` records nothing before it begins, so a step that ended just before it may not be stored
  yet. A file moved to another device, then a folder made under its old name: killed right there, the
  resume takes the new empty folder for the source and moves it too, under a numbered name.
- A folder moved into another one across devices, and that one moved back to the first name: killed
  between the two, the resume can fail with `notEmpty` and leave the items spread over both places.
- A file moved to another device and a later operation that cannot work: killed before the source is
  removed, the resume fails in its scan and leaves the file at both places.
- Rename `a` to `z`, copy `z`, delete `z`: killed before the first change, a retry is refused, because
  its plan is checked against the files and `z` does not exist yet. A resume works.
- A file moved to another device whose old name holds a folder by then: when its copy is at the target,
  the resume treats the folder as the source and the conflict policy decides. `overwrite` fails with
  `ALREADY_EXISTS`, `rename` moves the folder under a numbered name, `skip` skips it, `ask` asks.
- A file moved to another device with the policy `overwriteIfNewer`, over one of the same size and time:
  killed before the copy is recorded as made, the resumed job can end with the file at both places,
  because the copy is not proven and not older than its source.

A controlled restart and a shutdown (`docker stop`) ask each worker to stop first
(`WorkerHandle.stop`, at most 2 s, then SIGKILL) and store the steps it still reports. Intents are stored
and answered too, in the order they came with the steps before them, because the worker waits for the
answer before it removes a source.

## A skipped item stays

A later operation of a plan may rely on an earlier one: copy `a.txt`, then delete it. Nothing deletes or
replaces an item that was not copied or moved (`KeptSources`). The delete of the item, of a folder that
holds it or of something in it is skipped, an overwrite of it is skipped without a question, and a
warning names the item. What a skipped overwrite should have put there stays at its source in the same
way. Which skipped items count depends on the attempt:

- **In every attempt:** what the job itself could not take, with a warning: a link that leads out of
  the target's root, an item that is not a file, folder or link (step end `kept`, recorded as
  `skipped`). Nobody chose that. Also every input of a plugin operation that skipped anything, for any
  reason: a file or folder left out of an unpacked archive may exist only in it, and an archive that was
  not written, because its name was taken, has none of the originals.
- **After an earlier attempt** (a resume or a retry, `ExecutionInput.continues`): every item whose copy
  was changed since, and every item whose step was skipped, in this attempt or an earlier one. Files changed between the attempts, so what was
  skipped may exist nowhere else.

What the user's conflict policy, answer or skipped name leaves out in a first, undisturbed run is what
the plan says: with the policy `skip`, a copy that is skipped and a later delete of its source remove
the source, although the target holds another file. Resumed or retried, the same plan keeps it.

Limits: an item a later step moved elsewhere is followed only for a lost copy (above), and never the same item named through
another root or a link. A `writeFile` names no source, so its skip protects nothing. An edit of a finished
copy that keeps its size and its time (within 2 s) is not seen. When a plan copies a copy and deletes both
sources, a lost second copy is not made again from the first source; what is left of the sources is kept.

## Groups of steps

`StepWindow` runs files and links in groups of at most 64 steps or 8 MiB: one intent message and one
SQLite transaction, then the steps in order, then one `VfsProvider.sync` of the copies of moved
files (file contents at the same time, then each folder once), then the checks and removals of their
sources. Whatever else touches files (a folder, another kind of operation, a question, a free
numbered name) runs the waiting steps first, and so does an item whose source or final target (after
name rules) has the same name as one of theirs, in any folder: links and overlapping roots give one
folder several paths.

A folder may hold the files of waiting steps under any path, so names do not tell. When an operation
takes a whole folder, or a link, which may lead to one, the waiting steps run first and the item is
looked up again when it leaves its place (they change its time), and it goes before anything later is decided. The same holds
for a file that replaces a link.

A failure or a cancellation stops the group, but files already copied are still finished, checksums
included, so none stays in two places. Only a file above 8 MiB is not checksummed after a
cancellation, because the user would wait for it: its complete copy and its source both stay.

Copies are not synced: their source stays. A sync the filesystem does not offer counts as done.

A link that replaces something is made under the partial name and renamed over it, like a file. A
write whose storage reports an error only when the file is closed fails.

## Calls to the filesystem

A small file costs 28 calls on paths when it is copied and 8 when it is deleted (`fewer-calls.test.ts`
keeps it so). What is left out, and why nothing depends on it:

- The scan and a delete take files and links from the listing they just made. Folders are looked up
  again: a listing has no identity, and a folder may have become a link that must not be followed. A
  copy or move looks up every item again, because its intent needs `Entry.identity` and `Entry.born`.
- A temporary file is created exclusively without a look first. One of the same name can only be left
  from a killed attempt: it is then removed and the create repeated (`makeTemporary`).
- A copy reads a file of less than 256 KiB through the handle it was checked with (`read` with `now`),
  and asks for one byte more than the file should have, so one that grew shows. Such a file, or one
  that shrank, is read to its end as a larger one is.
- A copy gets the time and mode of the file it opened (`OpenedContent.opened`). When that is no longer
  the file the intent describes, the intent is recorded again before anything reaches the target. A move
  then keeps the source (`sourceChanged`).
- A rename inside one folder resolves that folder once.
- A job lists without child counts.
- A file from the listing that became a folder before its delete fails with `notEmpty` when the folder
  holds something, and its contents stay.

All path checks stay: every call resolves its path inside the root again, before and after a change.

### Synchronous in the worker

The job worker, and only it, makes these calls synchronously (ADR-0039): handing each to a thread took
longer than the calls. `LocalVfsProvider` calls the disk through `FsCalls`, and `SynchronousFs` alone
decides per call:

- The event loop gets a turn when the calls since the last one took 10 ms, so heartbeats, progress and
  a cancel go on.
- Data beyond the first 256 KiB of a file, and every `fsync`, stay asynchronous.
- A root whose calls are repeatedly slow is called asynchronously for the rest of the job (`SlowCalls`).
- `jobs.synchronousFileCalls: false` turns it off.
- A call that may have to wake a sleeping disk goes to a thread (`AwakeDisk`): the first of its kind in
  a folder (for a change: on the root), and again after 5 seconds without one. No other call on the
  root begins meanwhile. The job waits with heartbeats, longer than `jobs.heartbeatTimeoutSeconds` if the disk needs it.
- A call that never returns stops the heartbeat; the supervisor kills the worker and the job can be
  retried. The server waits at most 10 seconds for the removal of its partial files. A file that is
  only held for a moment (on Windows by a virus scanner or a search index) is tried again up to five
  times within about 1.5 seconds. A worker that
  the kernel keeps until its call returns ends, and its job fails, only when the disk answers.
- `ForkProcessLauncher` tells the end of a child only after its last messages, because Node may report the
  exit first when this process was busy, and they carry the job's result and name partial files. It
  waits until the link is closed, or until 2 seconds pass without another message. A worker that ended by itself is not
  reported as unresponsive when its heartbeat limit passes meanwhile.
- What a failed step could not remove itself is removed after its worker ended, in the same way.
- The start after a server stop searches the target folders of every interrupted job, plugin outputs
  included, also when an earlier start did not finish that. A search can be cut off: its worker is
  killed, reaches its limit of 5 minutes, of 100,000 entries per job, or cannot read a folder. So the
  jobs are marked before it (`job_unsearched`, schema version 10) until it ends well. A marked job that
  is no longer interrupted at the next start (it was resumed and ended) is searched again, without
  the limit on entries, at every start until that ends well. `WorkerPool.searchAgain` answers a group of
  jobs for each set of roots. Each group has a worker of its own and its marks are cleared as soon as
  its search has ended well, so a mount that does not answer keeps only its own jobs marked. At most two
  of these workers run at a time, never two that share a root (`Turns`), so a dead mount takes up one of
  the two at most; the other groups wait. With two dead mounts all wait until those searches reach their limit. The places come from the job's plan, so a job removed from the
  history (`jobs.retentionDays`) is not searched any more. Known limits: a tree that takes more than 5
  minutes to search is never finished, so its search begins anew at every start; a root that is no
  longer configured counts as searched, so partial files in it stay.
- Partial files that could not be removed by then are recorded (`job_left_files`, also when the job is
  removed from the history or its worker was stopped for a restart). The next start removes them by their exact paths, without a look at the
  rest of their folders, in a cleanup worker of its own, and forgets them only when that succeeded.
  Only their own job waits for it when it runs again, because it uses the same names. Files in a root that is no longer configured cannot be reached: they are named in
  the log and forgotten, and start no cleanup.

None of the guarantees above depends on the mode.

## Tests

`packages/job-runtime/src/executor/`: `overlapping-roots`, `folder-views`, `meeting-names`,
`resumed-plan`, `replaced-copy` (the user's file at the target of a killed step),
`changed-results` (the user removes, moves or edits a finished result after every kill of those plans),
`new-item-old-name` and `new-item-old-name-local` (a new item under the old name of a moved one, in memory
with and without creation times, and on real folders with a reused file number, skipped where the
filesystem reuses none; there also after a cancel and with a copy the user touched or edited),
`repeated-creation-time` (the same where the new item has the creation time of the old one too),
`dependent-operations` (later operations that rely on a step the kill or the user's file prevented),
`folder-order` (a folder or link that goes after files in it), `step-order`, `fewer-calls`, and `killed-plan`, which kills the worker before and after every single
change of 16 plans, resumes (also after a second kill) and expects the files of an undisturbed run;
the same with a retry in place of the resume; `killed-plan-local`, both on real folders with
asynchronous and with synchronous calls, without the disk syncs (slow, and they prove
nothing here, `step-order` pins them);
`packages/adapters-node/src/vfs/overlapping-roots.test.ts`; with real workers
`apps/server/src/jobs/`: `overlapping-roots.process`, `job-resume.process` (the worker is held at a chosen rename by
`apps/worker/src/test-support/disk-fixture.ts` and killed there, so few files are enough), and
`apps/server/src/composition/start-core.process.test.ts`; synchronous calls:
`synchronous-fs` and `slow-calls` in `packages/adapters-node/src/vfs/`, `apps/worker/src/file-calls.process`
(heartbeats, cancel, off switch, slow disk), `apps/server/src/jobs/job-hung-disk.process` and
`job-sleeping-disk.process`; times: `file-time` and `file-time.process` in
`packages/adapters-node/src/vfs/`.
