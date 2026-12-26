# File jobs

How the worker's executor (`rust/crates/job-runtime/src/executor`) copies, moves, renames and resumes
without losing a file. The rules below are behaviour, pinned by the tests named at the end.

## One item, several paths

Overlapping roots, bind mounts and links give one item several paths, so paths never decide whether
two items are the same.

- A lookup fills `Entry.identity` (local disks: device and inode). It is never sent to a client, and a listing does not
  carry it. It is absent where the storage has none (mounted archives, a filesystem without inodes);
  the paths decide then.
- `same_entry(a, b)` of the root registry tells one directory entry from two hard links of one file, which
  share an identity (`local_vfs/relation.rs`: same folder and name, the number of links, and an
  exact listing when only the case differs).
- **Onto itself.** `conflict_resolver.rs` answers `CYCLE` when the existing target is the source
  itself, with every conflict policy and before the user is asked. Only a rename or move inside one
  folder to another case of the name goes on.
- **Into itself.** Before anything is created, a folder is compared with the target's parent and all
  folders above it (`folder_lineage`, links resolved), and every folder of its tree with
  the target's parent and an existing target folder, which also finds a target mounted from inside
  the source (`into_itself.rs`, `scanner.rs`): `CYCLE`. A move on one device is not scanned; the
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
like it) as `stepsIntended`, and waits for `intentsRecorded`, sent when SQLite has it. An `editFile` sends its
intent only right before the rename (see "Replacing a file by its new version"). Steps that ended
go out before new intents, on the same ordered channel, so what a step did is stored before a later
one uses its names again (`one` renamed to `three`, then `two` to `one`). A delete after another kind
of step is recorded the same way, because it may remove that step's result; deletes before it that
recorded nothing (a missing item) do not change that.

When SQLite cannot store an intent, the step is made all the same and has no record. But when an older record of that step
is stored, the step fails before it changes anything (`IO_ERROR`, reason `notRecorded`): the old record would stay and be
taken for what the step did, by the next resume and by an undo. The older record is one of an earlier attempt, or in a
first attempt too the step's own: it was stored, then the source changed before the copy opened it, and the record of the
changed source could not be stored.

A resumed job reads the recorded steps first (`remaining_of` in `resumed_step.rs`, the one place that decides what is
left of a begun step; `ended_before` in `earlier_attempts.rs` alone accepts a step as ended):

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

**Creation times.** Where a filesystem keeps no creation time, the system may report 0 or the change time. 0 is
no `born`; a value equal to the change time is kept as `born_uncertain`, because a file written at once
has it too, with a real creation time. One certain value shows that the filesystem keeps creation times,
so two different ones mean two items (`may_be_other_item`). Two uncertain, different ones leave it open:
the item was changed, or it is a new one that got the number (ext4 gives it to the next file). Only an
item that is certainly the recorded one (`is_marked_item`: equal creation times) and was changed is moved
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

So the record says whether number and creation time prove anything (`StepIntent.weak`, `may_repeat`). They do
not when the item was created less than 2 s before the record or in the future, or when its creation time is
a whole number of 10 ms. FAT and exFAT keep creation times at that precision, so every file there is `weak`;
this needs no name of the filesystem. Elsewhere a time that round is
rare, or was set by a program that unpacked the file. With a `weak` mark, a source that was changed is left
alone, with the warning, when the marked item may have gone to the target (`may_have_gone`): its copy was
recorded as made (`copied`), or the item at the target has its creation time and that is a whole number of
10 ms, because a rename on FAT keeps the time and changes the number. Elsewhere a rename keeps the number,
and an equal creation time at the target only means that the user put a file there within one step of the
clock: the conflict policy decides about it as usual. An untouched source has the contents of the copy and
is finished without a warning, also when the target did not keep the time of the file. The price: a source that the user really edited in the moment between the
copy and its removal stays too, next to its older copy. The mark costs one more record per group of `weak`
files, and no comparison that was not made before.

**A folder renamed as a whole.** On FAT and exFAT a folder gets another number from the rename on Windows,
on Linux FAT32 when the volume is mounted again. So the number does not show that it is at the target. A new
folder under the old name must not be taken for one whose contents still have to go: its files would go into the
moved folder and replace those of the same name with the policy `overwrite` or `overwriteIfNewer`. The
executor therefore asks the creation time, which goes along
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
`verifyCrossDeviceMoveWithChecksum` says, and links by their target (`same_contents.rs`). Equal: the step
is ended without copying again. Different: the item is not the job's copy but an existing one, the
source stays and the conflict policy decides afresh. A target that changes after the comparison is
compared again right before the source goes (`verifyFailed`): it, and the source, count as unchanged
only with the same identity, creation time, size and time (`is_same_item`), because a new file can get the
number of a deleted one. An edit in place within the same millisecond is not seen. A target that cannot
be read proves nothing, so the conflict policy decides; a source that cannot be read fails the step. A
`writeFile` step compares the target with the plan's content. This reads at most the files of the group
that was cut off, and an undisturbed run never does it. A source that is gone leaves nothing to compare
with and still counts by kind, size and time.

An output of a plugin operation that was begun and not reported is written again under its partial name
(`NewOutput`) and compared with what the target holds. Equal: done. Different, for example an archive
whose bytes depend on the time it was made: the conflict policy decides, so a later delete of the packed
files may be skipped as below.

Every `mtime_ms` of a local file is its time in nanoseconds rounded down to milliseconds in one place
(`FileTime::floor_ms`), also before 1970, because a listing, a lookup and an open file must agree on it.
The time of a plugin's output that names none is taken once, for its record and for the file.

A retry (`RetryJob`) goes on like a resume, as a new job. It runs the whole plan of the failed job
under the same operation numbers, with a copy of all its recorded steps
(`copy_recorded_steps`, made before its worker can start) and the next `attempt`:

- A step recorded as `skipped` is never done again, nor is one recorded as `done` whose result is still
  what the job made or was used by a later step.
- What the failed job began is judged by the table above. A step that failed keeps its intent for this
  (schema version 8): a source that could not be removed is removed then.
- It keeps the conflict policy the user chose (brief 5.4, OQ-16). A file that was begun and cannot be proven
  is treated like any other whose name is taken: `ask` asks, `rename` takes a numbered name, `skip`
  leaves it at both places and counts it in the job's `result.itemsSkipped`.

### Finished steps are looked at again

Between two attempts the user may remove, move or edit what the first one made. So a resumed or retried
job checks its `done` steps once, before the scan (`check_done_steps`):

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
  result, or took or replaced the source (`later_changes.rs`).
- A move or a rename has no source left, a delete no result: they stay done.

A `done` step therefore keeps its target, and one without a source item (a plugin's output, a written
file) its intent too. The check uses the listings of the folders once more than eight items of one are
looked up (`found_items.rs`), and only a continued job runs it. The server reads only the steps of whole
operations for a retry.

A folder of a whole operation is recorded as `emptied` before its source folder is removed, and as
`done` after it. Steps of a folder that was moved with one rename are that one step.
A folder that kept a skipped item ends as `done` too, because a later operation may take what stayed.

An item finished on disk whose record did not come through is, in three cases, numbered or asked about once more
in a resume and in a retry. Nothing is lost: the user sees a second copy with a number, or a question for a file
that was already done. It needs a kill between the change on disk and its record, so it affects at most the
group that was cut off (64 steps or 8 MiB):

| Case                                                                                          | `rename`                                                       | `ask`                                                | Seen                                                |
| --------------------------------------------------------------------------------------------- | -------------------------------------------------------------- | ---------------------------------------------------- | --------------------------------------------------- |
| The target does not keep the time a copy is given (possible on some network shares)           | A second copy: `a.txt` and `a (2).txt`, or `a (2)` and `a (3)` | Asked again; the answer `rename` makes a second copy | Run, copy and move, executor over files in memory   |
| The target held another file of the same size and time, and the answer was `overwrite`        | Does not occur, the numbered name was free                     | Asked again                                          | Run, copy and move, executor over files in memory   |
| An output of a plugin whose bytes differ each time, such as an archive with its creation time | A second output                                                | Asked again                                          | Only read in the code (`plugin_output.rs`), not run |

The first two can be closed by comparing contents whatever the time says; that is planned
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
(at most 2 s, then SIGKILL) and store the steps it still reports. Intents are stored
and answered too, in the order they came with the steps before them, because the worker waits for the
answer before it removes a source.

### Kept for a later undo

Undo of a finished job (ADR-0055) is not built yet, but every job already keeps what it will need. None of it changes what a
resume, a retry or a cancel does: `recorded_steps` leaves the intent of a `done` step with a source out, as if it were gone.

- **The intent of a done step** stays: the mark of the item that was moved, and `replaced` when another item was in its place (not its own
  name in another case). A delete keeps none.
- **`ending`**: `renamed`, `copied` or `walked` (a folder that was gone through item by item), only when it is certain.
- **`made`**: the mark of a written file and of the copy that a move between disks made, as they are after the last change. The
  move looks at its copy anyway; a written file costs one more look. A copy on its own has none yet.
- **Folders** besides the steps (domain `JobFolder`): those the job made, with their mark, and those it removed because they were emptied.
  The worker sends them (`foldersChanged`) before the steps that ended, because a job that goes on meets only
  a step again that is not recorded. It waits for no answer, so a kill can lose the last ones.
  A `mkdir` of a folder that exists records none; nor do uploads and the files of plugin operations.

A retry gets all of it with the recorded steps. `step_records.rs` (`fdash-job-runtime`) kills jobs before and after every change, lets them go on and
takes them back with nothing but these records.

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
- **After an earlier attempt** (a resume or a retry, `ExecutionInput::continues`): every item whose copy
  was changed since, and every item whose step was skipped, in this attempt or an earlier one. Files changed between the attempts, so what was
  skipped may exist nowhere else.

What the user's conflict policy, answer or skipped name leaves out in a first, undisturbed run is what
the plan says: with the policy `skip`, a copy that is skipped and a later delete of its source remove
the source, although the target holds another file. Resumed or retried, the same plan keeps it.

Limits: an item a later step moved elsewhere is followed only for a lost copy (above), and never the same item named through
another root or a link. A `writeFile` names no source, so its skip protects nothing. An edit of a finished
copy that keeps its size and its time (within 2 s) is not seen. When a plan copies a copy and deletes both
sources, a lost second copy is not made again from the first source; what is left of the sources is kept.

## Replacing a file by its new version

An `editFile` (ADR-0049, `executor/edit_file.rs`) and a `writeFile` over an existing file go through one port,
`FileReplacement` (`local_vfs/replacing.rs`). At every moment the path holds the whole old file or the whole new one;
nothing is written into the old one.

1. **Open and hold.** The user has to be allowed to write the file, although the rename alone would not ask that: Linux asks
   `faccessat`, Windows the access list by opening it to write. The new version gets the name that the folder holds, so a
   plan that names `A.MP3` does not rename `a.mp3`; the name of the plan must then still stand for that same file. The file is opened without following a link. Windows: no other program may write to it meanwhile, and one
   that has it open to write already makes the file "busy". Linux: `flock`, which only fdash heeds, and a lease, which
   tells that a program wants to write (only on own files and local filesystems).
2. **Compare with the plan.** Size, time, and the SHA-256 of every `expected` part.
3. **Write beside it** under the announced partial name, then carry over what belongs to the file, sync, and read it back from the
   disk to compare it with the hash of what was written (`verifyFailed`).
4. **Record the intent** of an edit: the SHA-256 of the whole new file and the mark of the old one (`EditMarks`). SQLite syncs this
   record to the disk (`lasting_transaction`), so that a power cut does not lose it after the rename. Without the record there is
   no rename, and the job fails.
5. **Look again** by name: the same item with the same size, modification and change time, and nobody waiting to write. Then
   rename over it at once, and sync the folder (Windows: the file).

| Belongs to the file                       | Linux                                                       | Windows                             |
| ----------------------------------------- | ----------------------------------------------------------- | ----------------------------------- |
| Mode or attributes, access list           | carried (the access list as extended attribute)             | carried, also hidden and system     |
| Owner and group                           | carried when the server may give files away, else a warning | carried when it may, else a warning |
| Extended attributes, alternate streams    | carried, a warning for each kind the filesystem refuses     | carried                             |
| Creation time                             | cannot be set                                               | carried                             |
| File number, hard links, short name (8.3) | new                                                         | new                                 |

What could not be carried is told once per kind, with the first file and the number of the others.

**Nobody gets more access than before.** On Windows a new version whose access list does not have the entries of the old one is not put in
place: an edit leaves the file, and a `writeFile` takes the older way below, with its warning. Where the filesystem refuses the rights to change owner and
access list (a network share with the permission "Change"), the partial file is opened without them, and the same rule decides.

**What leaves one file as it is, with a warning, and lets the job go on:** changed since the plan, gone, held by a program, read-only,
a link, forbidden, encrypted or not on this disk, more than one name (hard links) without the user's choice (`separateHardLinks`),
and a `file` piece whose source changed. A full or failing disk ends the job. The free space is asked for the largest new
file, not for all of them, because each old one goes before the next begins.

**After a kill** the partial file is removed as every other. Size, time and the checked parts do not tell the old file from the new one: with
`keepTime`, a tag that grows into its padding keeps all three. So a resumed or retried edit asks its record:

| Recorded             | Found                                                     | Result                   |
| -------------------- | --------------------------------------------------------- | ------------------------ |
| no intent            | the file that the plan expects                            | made: no rename happened |
| no intent            | another one                                               | left, with a warning     |
| an intent with marks | the SHA-256 of the whole file is that of the new one      | done                     |
| an intent with marks | certainly the old file (its mark), as the plan expects it | made                     |
| an intent with marks | anything else                                             | left, with a warning     |
| an intent without    | anything                                                  | left, with a warning     |

When the file cannot be opened or read then (a program holds it), it stays too, and the warning does not say that it was not changed.

The checksum needs no file numbers or creation times, so it holds on FAT and network shares too. A `writeFile` needs none of this: its
content is all in the plan, so doing it twice makes the same file. Only an edit reads what it replaces.

Known limits:

- On Linux a program that opens the old file between the last look and the rename (some microseconds), or any time on a
  filesystem without leases, keeps the old file open, and what it writes is lost with it.
- FAT and some network shares on Windows replace no open file. There, and only when the rename says that the open file is the reason, the old file is let go and looked at again, so the
  same gap exists.
- A change that keeps size, modification time and the checked parts is not seen before the job; during it, Linux shows it by the
  change time and Windows forbids it.
- Reading back may be answered by the disk's own cache, and a disk that confirms a sync it did not do can lose the new file in a power cut.
- When the sync after the rename fails (`notSynced`), the step fails although the new file is in place; a retry sees that by the checksum.
- A resume reads the whole file of an interrupted edit once.
- Where the system cannot hold and replace the file at all, a `writeFile` falls back to the older way (partial file and rename)
  and warns that permissions and attributes were not kept. An edit never does.

## Groups of steps

`StepWindow` runs files and links in groups of at most 64 steps or 8 MiB: one intent message and one
SQLite transaction, then the steps in order, then one `sync` of the copies of moved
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

A small file costs 28 calls on paths when it is copied and 8 when it is deleted (`fewer_calls.rs`
keeps it so). What is left out, and why nothing depends on it:

- The scan and a delete take files and links from the listing they just made. Folders are looked up
  again: a listing has no identity, and a folder may have become a link that must not be followed. A
  copy or move looks up every item again, because its intent needs `Entry.identity` and `Entry.born`.
- A temporary file is created exclusively without a look first. One of the same name can only be left
  from a killed attempt: it is then removed and the create repeated (`make_temporary`).
- A copy reads a file of less than 256 KiB through the handle it was checked with
  and asks for one byte more than the file should have, so one that grew shows. Such a file, or one
  that shrank, is read to its end as a larger one is.
- A copy gets the time and mode of the file it opened (`OpenedFile`). When that is no longer
  the file the intent describes, the intent is recorded again before anything reaches the target. A move
  then keeps the source (`sourceChanged`).
- A rename inside one folder resolves that folder once.
- A job lists without child counts.
- A file from the listing that became a folder before its delete fails with `notEmpty` when the folder
  holds something, and its contents stay.

### Open folders instead of paths

A call keeps the folder it works in open and reaches items by their names in it, so no folder on the way can be
replaced by a link meanwhile. A file that is replaced while it is read is read to its end as it was.

No call holds a folder open for the next one: a disk mounted meanwhile is used at once. `remove_tree` keeps at
most 32 folders open and knows the others again by their device and inode, so a deep tree does not need
as many open files as it has levels.

### A target that another program holds

On Windows a program (a virus scanner, an editor) can have a file open and refuse that it is replaced. Every
rename in a root and between roots goes through `Located::rename`, for copies, moves and uploads. One that may
replace is tried again after a sharing violation, for about 1.3 s (`retry_while_held`); then the error is
told and the old file is as it was. A rename that may not replace is never repeated.

Error 5 (access denied) is told at once: a read-only file and a missing permission last. Windows also gave it, about
once in tens of thousands of quick overwrites of a new file on NTFS, while it named only `System` as a user
of the target. That lasted for over 20 seconds, so waiting is no cure. The cause in Windows is not known. This is a known
limit: the step fails with `PERMISSION_DENIED` and the old file stays as it was (OQ-18).

## Disks that hang or sleep

A job's file calls block its thread, not the heartbeat. `FileCallWatch` marks where each call begins and ends, of a
large file only the first 256 KiB; the heartbeat stops when it finds one call still running that ran at its last look.
The supervisor then kills the worker and the job can be retried. `jobs.synchronousFileCalls: false` turns the watching
off.

- A call that may have to wake a sleeping disk is not watched (`AwakeDisk`): the first of its kind in
  a folder (for a change: on the root), and again after 5 seconds without one. The job waits with heartbeats,
  longer than `jobs.heartbeatTimeoutSeconds` if the disk needs it.
- A worker that the kernel keeps until its call returns ends, and its job fails, only when the disk answers.
- The server waits at most 10 seconds for the removal of a killed worker's partial files. A file that is
  only held for a moment (on Windows by a virus scanner or a search index) is tried again up to five
  times within about 1.5 seconds.
- The end of a child is told only after its last messages, because they carry the job's result and name partial files. A worker that ended by itself is not
  reported as unresponsive when its heartbeat limit passes meanwhile.

The conformance cases with bad disks use the cargo feature `disk-faults` ([testing](../testing.md)), which no other
build has.

## Messages before the disk changes

A thread writes the messages of a link, so one that was sent may still wait when the worker is killed. The
partial file a step is about to make and the steps about to begin are different: `Outbox::send`
(`comes_before_the_disk`) returns only when they are in the pipe, where they outlive the worker. The job's
own thread then writes what waits, which is faster than waking the other one.

A cancel ends every wait for the server except one: the group whose files are already copied still records
that (`WhenCancelled::WaitOn`) before its sources go. That wait ends with the answer or with the link.

## Partial files after a stop

- What a failed step could not remove itself is removed after its worker ended, in the same way.
- The start after a server stop searches the target folders of every interrupted job, plugin outputs
  included, also when an earlier start did not finish that. A search can be cut off: its worker is
  killed, reaches its limit of 5 minutes, of 100,000 entries per job, or cannot read a folder. So the
  jobs are marked before it (`job_unsearched`, schema version 10) until it ends well. A marked job that
  is no longer interrupted at the next start (it was resumed and ended) is searched again, without
  the limit on entries, at every start until that ends well. `WorkerPool::search_again` answers a group of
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

## Limits

The job's thread has a stack of 64 MiB, because the executor goes down a tree by recursion.
`raise_open_file_limit` lets a process open as many files as the system allows.

## Tests

`rust/crates/job-runtime/tests/executor/`: `overlapping_roots`, `folder_views`, `meeting_names`,
`resumed_plan`, `replaced_copy` (the user's file at the target of a killed step),
`changed_results` (the user removes, moves or edits a finished result after every kill of those plans),
`new_item_old_name` and `new_item_old_name_local` (a new item under the old name of a moved one, in memory
and on real folders),
`repeated_creation_time` (the same where the new item has the creation time of the old one too),
`dependent_operations` (later operations that rely on a step the kill or the user's file prevented),
`folder_order` (a folder or link that goes after files in it), `edited_file` and `edited_file_local` (edits, in memory and on real
folders), `step_order`, `fewer_calls`, and `killed_plan`, which kills
the job before and after every single change of its plans, resumes and expects the files of an undisturbed run.
`rust/crates/os/tests/`: what a new version takes over. `rust/crates/adapters/tests/vfs/`: `overlapping_roots`, `item_identity`, `held_files`, `file_time`. With real workers
the conformance cases `edited-files`, `overlapping-roots`, `job-isolation` and `killed-worker`, and with `--faults` `killed-edits` (killed at
every single file call), `killed-jobs`,
`killed-retries`, `random-kills`, `hung-disk`, `sleeping-disk` and `slow-call`.
A clean end of the server: `rust/crates/server/tests/shutdown.rs`; heartbeats and cancel: `rust/crates/server/tests/worker_files.rs`.
