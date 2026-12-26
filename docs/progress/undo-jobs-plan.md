# Undo of a finished job

Plan of 2026-12-26. The decision is [ADR-0055](../adr/0055-undo-of-finished-jobs.md) (`Accepted` by the owner, 2026-12-26). **Step 1,
the records, is built** (section 13); nothing a user sees is. The brief is unchanged; the wording proposed for it is in section 11.
Section 1 describes the code before step 1.

Decided by the owner: a finished job can be taken back in the core, for every plugin and for a move or rename done by
hand, after a preview that the user confirms. Deleted and overwritten files do not come back (a trash is another
feature). Files changed or gone since are left out and named in the preview. The order of the work: first moves, renames, new
folders and small written files, always with a preview; copies later. The recommendations of section 12 hold.

**The rule above all others: Undo touches only what the job itself made or moved, and only what is unchanged since.** In
doubt it leaves the item alone and says so.

**Recommendation in short.** The core builds an ordinary plan from the recorded steps, shows it, and runs it as a new job.
Three things are new: the steps keep what they already know about each file, a few facts nobody records today are
recorded, and each operation of such a plan carries a condition that the worker checks right before it acts. First come
moves, renames, new folders and small written files; copies come second; files written by a plugin's own operation stay.

## 1. What the code does today

Paths below are in `rust/crates/`; `executor/` is `job-runtime/src/executor/`, `sqlite/` is `adapters/src/server/sqlite/`.

| Fact                                                                                                                                                                                                                                | Where                                                                                                   |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Before a file is moved, copied or renamed, its kind, size, time, file number and creation time are stored (`StepIntent`, column `intent_json`), and the worker waits for that.                                                      | `domain/src/step_intent.rs`, `executor/step_window.rs` `run_steps`                                      |
| **When the step is done, this is deleted**: a `done` step with a source gets `intent_json = NULL`. Old path, new path, status and bytes stay. So the way back is known today, but not whether the file there is still the same one. | `sqlite/saved_steps.rs`                                                                                 |
| Nothing says how a step ended: by one rename, by copy and delete, or folder by folder. `StepEnd` knows it for files and is dropped.                                                                                                 | `executor/step_window.rs` `end_step`, `executor/transfer_folder.rs` `end_whole`                         |
| Nothing says that a step replaced a file. Only `lookalike` is stored, when the old file had the same size and time.                                                                                                                 | `StepIntent::new`                                                                                       |
| `mkdir` of a folder that exists is recorded as done like one that made it.                                                                                                                                                          | `executor/simple_operations.rs` `make_folder`                                                           |
| Folders below a copied or walked folder leave no step, whether made at the target or removed at the source. An empty one leaves no trace. One that got a numbered name stays `started` for ever, also in a job that succeeded.      | `executor/transfer_folder.rs`                                                                           |
| `seq` starts at 1 again in every attempt, so it does not order the steps of a resumed or retried job. The operation index does.                                                                                                     | `executor/execution_state.rs`                                                                           |
| An upload records no steps, only counts.                                                                                                                                                                                            | `application/src/jobs/upload_jobs.rs`                                                                   |
| Steps live as long as their job: 30 days (`jobs.retentionDays`), or until the user removes the job or presses "Clear finished". A retry gets a copy of the recorded steps of the failed job.                                        | `sqlite/job_list.rs` `prune_jobs`, `application/src/use_cases/job_control.rs`, `sqlite/copied_steps.rs` |
| There are no locks on paths. Two jobs may run on one root at a time (`maxConcurrentPerRoot`: 2); what protects files are the checks right before each step.                                                                         | `application/src/jobs/job_rules.rs` `Slot`                                                              |
| A rename that may not replace is one atomic call on Linux (`NOREPLACE`). Where a file system does not offer that, the core looks first and then renames.                                                                            | `os/src/fs/linux/folder.rs` `rename`                                                                    |
| Moving a folder onto an existing folder merges the two, with every conflict policy. A `delete` takes everything below a folder and compares nothing.                                                                                | `executor/conflict_resolver.rs` `decide`, `executor/simple_operations.rs` `delete_tree`                 |

So the records say **where** files went, also after a crash (the step is stored before the disk changes, and what the last
group of at most 64 steps did is judged from its intents). They do not hold enough to go back **safely**. A plain
"move it back" plan would also be unsafe with today's operations: it could merge folders and delete without a look.

After a power cut the last transactions can be missing (`synchronous=NORMAL`). An undo then takes back less, never more.

## 2. What can be taken back

"Exactly" means the same item under its old path, with its contents, size and time.

| What the job did                                  | Back     | What Undo does, and when it does not                                                                                                                                                                                              |
| ------------------------------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rename, or move on one disk (file, link)          | exactly  | One rename back. Not when the item changed or is gone, or its old name is taken.                                                                                                                                                  |
| Rename, or move on one disk, of a whole folder    | exactly  | One rename of the folder. Not when anything in it was added, removed or edited since, when it is not certainly the same folder, or when anything has its old name (never merged).                                                 |
| Move to another disk                              | partly   | File by file: copy, sync, verify, delete, as every move between disks. Contents, time and mode return; owner, access lists, extended attributes, hard links and creation time were lost by the move itself. Folder times are new. |
| Move into a folder that existed (merge)           | as above | Item by item, as recorded. The folder that existed stays with what was in it.                                                                                                                                                     |
| New folder (`mkdir`, or made by a copy or move)   | exactly  | Removed only if this job made it, it is the same one, and it is empty.                                                                                                                                                            |
| Folder a move emptied and removed                 | partly   | Made again, also an empty one; its times and rights are new.                                                                                                                                                                      |
| Small file written from a plan (`writeFile`)      | exactly  | Removed when unchanged. Its content is in the plan of the job.                                                                                                                                                                    |
| Copy                                              | exactly  | The copy is removed when it is unchanged **and the original is still at its place, unchanged**, and is not the same file. Otherwise the copy may be the last one and stays. A copy out of an archive stays.                       |
| Move or rename that replaced a file ("Overwrite") | partly   | The moved file goes back. The file it replaced is lost, and the preview says so.                                                                                                                                                  |
| Copy or written file that replaced a file         | never    | Stays. Without the old file, removing the new one only leaves a hole.                                                                                                                                                             |
| Conflict answers Skip and Rename                  | exactly  | Skipped: nothing happened, nothing to do. Numbered name: the recorded target is the real one.                                                                                                                                     |
| Delete                                            | never    | Listed as "deleted for good". The other steps of the job can still go back.                                                                                                                                                       |
| Plugin operation (pack, unpack, convert)          | never    | Its files stay: an archive may hold the last copy of what it was made from, and a packed folder is not recorded file by file. Section 9 has the wider variant.                                                                    |
| Edit inside a file (`editFile`, ADR-0049)         | not yet  | Stays, and the preview says so. The step knows the old and the new file, but the old bytes are gone (section 13).                                                                                                                 |
| Upload                                            | never    | The original is on another device and cannot be looked at.                                                                                                                                                                        |
| Mounts, downloads, plugin tasks                   | none     | They change no files. A mounted archive is read-only.                                                                                                                                                                             |

**Failed, cancelled and retried jobs.** Every step recorded as done can go back, whatever the job's end. A step that was
begun and never reported goes back only as a rename that is proven (`StepIntent::was_renamed`: source gone, the item
itself at the target); any other is left alone and named. A failed job that was retried is undone through its retry, which
holds the steps of both. An interrupted job (the server stopped) has to be resumed or cancelled first, so that two jobs
never disagree about the same steps. `CancelJob` keeps such a job in the history; removing it takes its steps away.

## 3. How an undo is made

1. **Read.** `UndoJob` (application) reads the ended steps in pages. It needs the user's own job (`own_job`), one that ended,
   and the right disks in the drives (`Job.disks`, as in `RetryJob`).
2. **Build** (domain, pure): operations in reverse order of their index, never by `seq`; within one operation children
   before folders. It uses today's operations: `rename` in one folder (such small plans keep the fast lane), `move`,
   `mkdir` for old folders that are missing, `delete` for what the job made. A path of an earlier moment is translated to
   where the item is now (the job moved a file into a folder and then renamed the folder).
3. **Look** at each item, 16 at a time, as `check_paths` does for every plan. What fails its condition is left out with
   a reason. What remains is a plan with origin `core`, policy `skip`, and `Plan.undo { job_id, guards }`, one guard for each
   operation. `Plan::without` drops the guards of unticked operations too.
4. **Preview and submit** as today: `PlanStore`, `POST /jobs`, access and validation again. `check_paths` leaves guarded
   operations out: a file that vanished after the preview must be skipped, not stop the rest.
5. **Run** as a new job. The worker asks the guard before each step; one that does not hold skips the step and says why.
   Steps, resume, retry, cancel and progress are the existing ones. A resumed undo judges a begun step first
   (`remaining_of`) and asks the guard only when the step has not happened.

| Guard           | Holds when                                                                                                                                                         | Then                                                                             |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| `back`          | the item is the recorded one, and nothing is at the old path (except the item itself, for a name that differs in case)                                             | move without replacing; an item that went by a rename goes back only by a rename |
| `remove-file`   | the file is the recorded result; for a copy also: the original is there, unchanged, and another file (file numbers, and the marker of `FolderViews` for two views) | remove this one file                                                             |
| `remove-folder` | the folder is the one the job made                                                                                                                                 | `remove(path, recursive = false)`: the system refuses a folder that is not empty |

"Goes back only by a rename" stops an undo from copying gigabytes onto the system disk when the old folder was on a disk that
is not mounted now.

**Is it still the same file?** No contents are read. One function in the domain, used by the preview and by the worker:

- Kind, size and modification time must be equal. The time is the one read back after the step, not the one that was set.
- A creation time that is certainly another one refuses, whatever else is equal.
- An equal creation time, or an equal file number where the file system has no creation time, makes it certain. A
  different file number alone does not refuse: its device part can change when a disk is mounted again.
- Neither known: a file may still go back (nothing is lost by that), but **nothing is removed and no folder is moved**.

**Is a moved folder unchanged?** It needs the certain proof above, and nothing in it may be newer than the end of the job: the
worker walks it in the scan phase, before the first step, and looks at the times of its files and folders (a new, removed
or renamed item changes the time of its folder). The preview walks at most 10,000 items and says when the rest is checked
only by the job. Folders that the undo itself changed do not count against it after a resume. A file whose time was in the
future before the job makes its folder stay, which is safe.

An edit that keeps size and time to the millisecond is not seen, as in every job today.

**Checked by an experiment** (NTFS on Windows, 2026-12-26, own files in `.test-tmp`): a rename into another folder kept file
number, modification time and creation time of a file and of a folder; a new item changed the folder's modification time;
an edit of a file in the folder changed nothing about the folder, so the walk is needed. `file-jobs.md` has measurements for
FAT32, exFAT and Linux: on FAT under Windows the number changes, and a file renamed onto a name freed a moment before gets
another creation time. Such a file is left out.

## 4. What is recorded in addition

| Record                                                                                | How                                                                                                                                                                                                 |
| ------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The mark of the source                                                                | Already stored; the row is no longer cleared when the step is done. `recorded_steps` keeps answering it only for steps without a source, so a resume behaves as before.                             |
| `end`: `renamed`, `copied` or `walked`                                                | New field of `stepsDone`. Needed: a folder whose rename was refused, and which was then walked and kept a skipped item, still has the intent of the rename and would look like one.                 |
| `made`: time, file number and creation time of the result of a copy or a written file | A move between disks looks at its copy anyway (`remove_copied_source`). A copy asks the open file before it closes it: one more call on a handle, none on a path (the 28 of `fewer_calls.rs` stay). |
| `replaced`                                                                            | One flag in the intent, known when the conflict is decided.                                                                                                                                         |
| Table `job_folders` (job, path, operation, made or removed, mark)                     | Sent with the next `stepsDone`, nobody waits for it. It cannot be a step: `ended_before` would then skip the contents of the folder in a resume. Lost in a crash, an empty folder stays.            |
| `jobs.undoes`, and `jobs.marked` (this job kept its marks)                            | Two columns. Jobs that ran before the feature have no marks and offer no Undo.                                                                                                                      |

A retry copies the new fields and the folders with the steps. The marks never leave the server: they are not in
`PlanSchema` (which clients see) but in fields of the worker's job message and of the stored plan.

**Size and time**, measured with a copy of the table and its indexes, 100,000 steps in groups of 64, long film paths,
`node:sqlite` on the loaded workstation, median of three runs:

| 100,000 files             | Database | Writing both records of all steps | Removing the job |
| ------------------------- | -------- | --------------------------------- | ---------------- |
| today                     | 52.4 MB  | 2.4 s                             | 0.5 s            |
| marks kept (moves)        | 54.4 MB  | 2.5 s                             | 0.7 s            |
| marks and `made` (copies) | 68.4 MB  | 2.6 s                             | 1.2 s            |

Keeping the marks costs almost no space, because each row is first written with its mark and the space is not given
back. The differences in time are about as large as the noise. **Not measured:** the real worker with its messages, and
the extra call of a copy; `pnpm bench:core` decides in step 1.

**How long:** as long as the job is in the history, 30 days by default. No second period and no second cleanup.

**Limit:** at most 50,000 operations in one undo, the number a client may name in a plan request today. 100,000 would come
near the 64 MiB of a worker message and the 50 MB of all pending plans (estimated). A folder moved by one rename is one
operation, whatever it holds. Beyond the limit the user is told and nothing is changed.

## 5. Chains, rights and other jobs

| Case                                     | What happens                                                                                                                                           |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Undo of an undo                          | An undo is a job with steps of its own, so it can be undone the same way. That is the "Redo"; nothing extra is built.                                  |
| Undo pressed twice                       | The second preview finds nothing at the new places and says "Nothing left to undo". After a partly done undo it offers the rest.                       |
| Job 1 moved a to b, job 2 moved b to c   | Undo of job 1 alone: b is gone, the file is left out with "If a newer job moved it, undo that one first." Newest first takes everything back.          |
| An old job after newer ones              | Every item is judged on its own. Another file under the name by now has another mark and is left alone.                                                |
| Another job runs there                   | Undo waits in the queue as any job. If both touch one file, the guard finds it changed or gone and skips it. The undone job itself must have ended.    |
| Read-only or removed root, missing drive | Its items are left out with the reason, the rest can go. Another disk in a drive refuses the whole undo (`otherDisk`), as for a retry.                 |
| Permissions of the system                | The step fails and so does the job, with today's Retry. What went back stays back.                                                                     |
| Rights and identity                      | `AccessPolicy`: `Control` on the job, `Read` and `Write` on every path. Another user's job is `NOT_FOUND`. The undo job belongs to the user who asked. |
| The plugin is gone or disabled           | No matter: the undo is a plan of the core and needs no plugin code.                                                                                    |

## 6. What the user sees

A web feature module `undo` (as `retry`), over the core's route.

- **Jobs list and job details:** a button "Undo" on a job that ended and may have something to take back. An undone job
  says "Undone", derived from the undo job in the list; the undo job is called "Undo: Move 300 items".
- **Right after a job:** the job's chip, which stays for a moment after success, has Undo as its button. No new message:
  successes show only on their chip (owner, 2026-12-21).
- **Key:** `Ctrl+Z` in a file list (free today) and the command "Undo last job": the newest job that can be undone and is not
  undone yet. In a text field the key keeps its usual meaning. It opens the preview and never runs at once.
- **A job without anything to take back** (a delete, an upload) has no button.
- **Phone:** the same button in the row of the jobs sheet; the preview is the bottom sheet every dialog is (`Modal`).

The preview is today's plan dialog with its ticks, another heading and a second list:

```
Undo: Move 300 items
296 items go back. 4 stay as they are.
[x] /media/Movies/Alien (1979)/Alien (1979).mkv  ->  /media/in/alien.1979.mkv
[x] Remove the folder /media/Movies/Alien (1979) if it is empty
Stay as they are (4)
    /media/Movies/Dune (2021)/Dune (2021).mkv   Changed since
                                              [Cancel]  [Undo 296 items]
```

| Reason                     | Words                                                               |
| -------------------------- | ------------------------------------------------------------------- |
| `gone`                     | Not there any more. If a newer job moved it, undo that one first.   |
| `changed`                  | Changed since; for a folder: Something in this folder changed since |
| `nameTaken`                | Its old place is taken by another item                              |
| `originalGone`             | The original is gone or changed, so this copy stays                 |
| `replacedFile`             | It replaced a file that cannot come back                            |
| `deleted`                  | Deleted for good                                                    |
| `rootReadOnly`, `rootGone` | This place is read-only now; This place is not available now        |
| `uncertain`                | fdash cannot tell whether this is still the same item               |
| `pluginFile`               | Made by a plugin; remove it yourself if you do not need it          |

A moved file that replaced another says "The file it replaced stays lost". What the worker skips later is counted in the
result of the undo job and named in its warnings, as today.

**For plugins.** A page calls `undoJob({ jobId })` of the SDK (frame call `job.undo`, capability `frame.undo`). fdash shows the
core's preview; the answer is `{ jobId }` of the undo job, or `null` when the user cancelled or nothing can go back. The rules of
ADR-0045 apply: only jobs of plans that this plugin proposed, and undos of them (`NOT_FOUND` otherwise); only while the user is
in the page (`CONFLICT`); an open preview is never replaced; a detached window refuses with `UNSUPPORTED`; the dialog counts as
one the user did not ask for, so Undo takes no press in its first second. `job.changed` reports the undo with `undoes`, so a
page can refresh. A plugin needs no code for Undo: the core offers it for its jobs anyway.

## 7. API changes, all additions

- **HTTP** (next minor version): `POST /jobs/:id/undo` answers `{ plan?, leftOut: [{ path, to?, reason }], leftOutCount }`, with
  at most 1,000 entries in `leftOut`. It only builds a pending plan and changes no file; `POST /jobs` starts it, idempotent as
  today. `reason` is a plain text with documented values, because a new value of an enum would be a breaking change (ADR-0048).
  New optional fields: `Plan.undoes`, `Job.undoes`, `Job.undoable`. The label stays that of the original job, because a new kind
  of label would be breaking too.
- **Plugin API** (next patch before 1.0): capability `frame.undo`, frame call `job.undo`, `undoes` in `job.changed`. Nothing in
  the WIT.
- **Inside:** worker protocol + 1 (`end`, `made`, folders, guards), SQLite schema + 1, port `JobRepository` (a page of ended steps,
  the folders of a job). New columns and a new table lose no stored data.

## 8. How it could destroy data, and what prevents it

| Danger                                                                      | Prevention                                                                                                                                                                                   |
| --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| It replaces a file that has the old name now                                | Guard, then a rename that may not replace. Left: on a file system without that call another program could take the name in between, as in every job today.                                   |
| It merges a folder into a new one of the old name                           | `back` needs a free name, also for folders.                                                                                                                                                  |
| It takes the user's new or edited files away with a folder                  | The folder is walked first and stays when anything in it is newer. Left: a file added between that look and the rename moves along; it is not lost.                                          |
| It removes a copy that is the last one                                      | The original must be there and unchanged at that moment. It does not matter who removed it: the user, a later job, or a later step of the same job.                                          |
| Original and copy are one file by now (a link, another mount)               | Equal file numbers refuse; the marker of `FolderViews` finds two views of one folder.                                                                                                        |
| It removes or moves another file that has the name now                      | The mark. Without a certain proof nothing is removed.                                                                                                                                        |
| It removes a file the user edited                                           | Size and time. Not seen: an edit that keeps both.                                                                                                                                            |
| It removes a folder with the user's files                                   | Only a folder this job made, only empty, never recursive.                                                                                                                                    |
| It removes a folder that existed before the job                             | `job_folders` holds only folders the job really made.                                                                                                                                        |
| The file changes between the check and the step                             | The worker looks right before each step. A moved file would be in the wrong place, not lost. For a removal the gap between look and call is left, the same as in a move between disks today. |
| Killed in the middle of a move between disks                                | Today's order: copy, sync, verify, delete. The file is in at least one place at every moment.                                                                                                |
| Files land on the wrong disk (old disk not mounted, another one in a drive) | Renamed items go back only by rename; `Job.disks`; a missing root is an error; new folders are in the preview.                                                                               |
| Undo and retry of the same job at once                                      | Undo needs a job that ended and was not retried; the coordinator decides about both in one turn.                                                                                             |
| Records are missing or cannot be read                                       | A step without its record is left out.                                                                                                                                                       |
| A plugin starts an undo behind the user's back                              | Only the user's press runs it, with the pause of ADR-0045.                                                                                                                                   |

## 9. Variants

1. **Minimal: moves, renames, folders.** Never removes a file. A plugin's small text files stay behind, and so do their
   folders. Copies have no Undo.
2. **Two deliveries (recommended).** First the minimal variant and the small written files, which covers the owner's example.
   Then copies, which need the `made` mark in each copy and are the only case that removes large files.
3. **Full.** Also files of plugin operations, when every input is a file that is unchanged (unpack: yes; pack of a folder: no).
   It needs marks of all inputs and of every written file, and the rule is hard to explain. Not recommended now; nothing in
   variant 2 stands in its way.

## 10. Steps of work, tests, risks

| Step | Content                                                                                                                                               | Size |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| 1    | Records: keep marks, `end`, `replaced`, `made` for written files and moves between disks, `job_folders`; retry copies them; measure with `bench:core` | M    |
| 2    | Domain: "is it the same item", the builder of the undo plan, guards in `Plan`; property tests                                                         | M    |
| 3    | Worker: guards in rename, move, `mkdir` and delete; the walk of a folder; skip instead of fail; resume of an undo                                     | L    |
| 4    | `UndoJob`, route, fields, access, left-out list; conformance cases                                                                                    | M    |
| 5    | Web module: button, chip, `Ctrl+Z`, preview with the second list, Cancel for an interrupted job; phone; e2e                                           | M    |
| 6    | Plugin call `undoJob`, SDK, guide, page case                                                                                                          | S    |
| 7    | Second delivery: copies (`made` in copies, the check of the original)                                                                                 | M    |

Step 1 alone is worth an early release: only jobs that ran with it can be undone later.

**Tests.** All of them work on files they make themselves, in memory or below `.test-tmp/`, never on a drive or a home folder.

- Property (domain and executor over files in memory): any valid plan on a random tree, then its undo, gives the tree before,
  less what section 2 calls lost. With random changes by "the user" between the two, none of the user's files ever changes.
- Executor: `killed_plan` runs undo plans too (killed before and after every single change, then resumed), also with a new
  file put under the old or the new name at every such moment.
- Conformance `undo`: rename; move of 140 files (more than two groups); whole folder, untouched and with an edit deep inside;
  merge; other disk; overwrite; failed, cancelled and retried job; undo of an undo; two jobs in a chain; changed, gone and taken
  names; read-only root; a plugin's job with the plugin disabled. Another user's job is a test of the application layer.
  Fault case `killed-undo`: core and worker killed in the middle, then resume and retry.
- Page API case for `job.undo`; e2e on desktop and phone; the new route in the deny-all test.

**Risks.** The worker's executor is the most delicate code of fdash, and step 3 touches it: guards belong in one place before a
step, not in each branch. File systems that report neither creation times nor steady file numbers (some network shares) offer
less Undo. A program that writes into every folder (thumbnails, indexes) makes moved folders stay. Undo may invite careless
jobs, so the preview has to name what is lost.

## 11. Wording proposed for the brief (not applied)

- Section 1.3: "Trash, undo history." becomes "Trash. (Undo of a finished job left this list: ADR-0055.)"
- Section 5.3, after the domain services: "**Undo.** The core can build a plan that takes a finished job back, from the steps the
  job recorded. It touches only what the job itself made or moved and what is unchanged since: each of its operations carries a
  condition the worker checks immediately before the step. It never replaces, never merges folders, removes a folder only when it is
  empty and a copy only while its original is there. What does not meet its condition is left out and named in the preview.
  Deleted and replaced files do not come back. An undo always needs the user's confirmation, is an ordinary job, and can be
  undone itself."
- Section 9, table of routes: "`POST /jobs/:id/undo` | Builds the plan that takes a finished job back, and lists what stays as it is".
- Section 10.3: "`job_steps` keeps what identifies each item (size, times, file number) as long as its job; `job_folders` holds the
  folders a job made or removed."
- Section 16, backlog: "trash and undo" becomes "trash".

## 12. Questions for the owner

The owner agreed to the recommendations on 2026-12-26.

1. Should Undo also remove copies? **Yes, as the second step, and only while the original is still there.**
2. Something in a moved folder changed since. Does the folder stay? **Yes, it stays and the preview names it, so your new files are never moved without you knowing.**
3. A moved file replaced another one. Does it still go back? **Yes, with the note that the replaced file stays lost.**
4. Does "Clear finished" also take away the chance to undo those jobs? **Yes, and its tooltip says so; otherwise Undo stays for 30 days.**
5. Does undoing a single rename also show the preview? **Yes, always the same way; we can shorten it later if it annoys.**
6. Is it fine that archives and unpacked files stay? **Yes, because an archive may hold the last copy of your files.**

## 13. Step 1 as built

What is kept is described in [File jobs](../architecture/file-jobs.md) ("Kept for a later undo") and
[Stored state](../architecture/stored-state.md). What differs from the design above, or came out while building:

- `end` is called `ending` (`end` is a word of SQL). It is recorded only when it is certain. A step without it, which a
  resumed job found done on one disk, may go back only by a rename.
- The folders are a message of their own (`foldersChanged`), sent right before the next `stepsDone`. Nobody waits for it. In the
  other order, a stop of the server between the two would lose the folders for good: only a step that is not recorded is met again.
- **A failed write leaves a record missing, never wrong.** When the server cannot store what a step is about to do, the job goes on as before, unless an earlier attempt
  left another record of the same step, or this one did and the source changed before it was opened. That one would stay and tell the wrong thing (that nothing was replaced), also to a
  resume. Then the job fails before it touches the file, with the reason `notRecorded`, and can be retried.
- What the records cannot rule out: a power cut can lose the newest transactions (`synchronous=NORMAL`) while the change on the disk
  stays, so an older record of a retried step can survive; an identical file (size, time, contents) that the user put at the target while the job was down counts
  as the job's; and `replaced` speaks of the last attempt only, not of what an earlier one replaced.
- A copy that is found at its target after a stop has no `ending` when its source is gone: the user may have renamed it there.
- `jobs.marked` is true for every new job, and a retry inherits it: with steps of an older job it has no marks for some of them. It does
  not promise that every record could be stored.
- Files that a plugin's operation writes, their folders and uploads are not recorded, because they never go back. A step
  that deletes loses its mark as before.
- **Edits do not go back yet.** Nothing more is recorded for `editFile`: its step already keeps the mark of the old file and the
  checksum of the new one. What is missing are the old bytes, which take as much space as the edited parts, and a rule for how long to
  keep them. That is a decision of its own.

For steps 2 and 3, from killing the worker at every change and taking the job back with nothing but its records (`step_records.rs`):

- A folder that was moved file by file can end while some of its steps stay `started`: their files were gone from the source when the job
  went on. So an undo also reads the begun steps, and takes one whose source is gone and whose target proves it (`has_landed`).
- A copy that a killed worker did not report has no `made`. It is known by kind, size and time only, so it may go back and is never
  removed as "certainly the one".
- An empty folder that a killed worker made and did not report can stand at the old place and block the rename of a folder back. Undo
  leaves both and says so.

**Measured** on 2026-12-26 (Windows 11, NTFS, release builds of the commit before and of this one, `pnpm bench:core`, four alternating
rounds of 5 repetitions, 10,000 files of 1 KiB, median of 20; another agent worked on the machine):

| Job                                                   | Before   | With records |         |
| ----------------------------------------------------- | -------- | ------------ | ------- |
| `copy-small-files`                                    | 7,114 ms | 7,176 ms     | + 0.9 % |
| `merge-within-root` (new; a rename and step per file) | 4,288 ms | 4,272 ms     | - 0.4 % |
| `move-within-root` (one rename of the folder)         | 20.3 ms  | 20.4 ms      | + 0.6 % |
| `delete-small-files`                                  | 1,224 ms | 1,221 ms     | - 0.3 % |

`fdash-server.exe` grew by 72 KB, from 32,653,312 to 32,724,992 bytes. **Not measured:** a move between two disks, whose steps
carry one more mark (`made`), and a job on Linux.
