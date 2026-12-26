# ADR-0049: Editing files in place

- **Status:** Accepted (owner, 2026-12-26); step 1 of the order of work is built
- **Date:** 2026-12-25

## Context

A plugin that writes tags changes a few hundred bytes of a file of 5 MB to 50 GB. Plugins return plans and never write
(principle 4), and no operation of a plan can change a file: `writeFile` replaces a whole one of at most 1 MiB. The
owner wants a full copy of the file to be made only when nothing else works. The core shall know no format.

What there is, and what is missing:

| Part               | Today                                                                                                          | Missing                                                  |
| ------------------ | -------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| Operations         | `domain/src/operation.rs`: mkdir, copy, move, rename, delete, writeFile, plugin operation                      | a change of an existing file                             |
| File calls         | `os/src/fs/file.rs`: read at an offset, append, sync, set time                                                 | write at an offset, set length, clone, lock              |
| Replacing a file   | partial file and rename; `simple_operations.rs` `write_small_file` keeps no mode, `file_copy.rs` mode and time | owner, ACL, extended attributes, alternate streams       |
| Killed jobs        | recorded steps with intents, resume and retry (`step_intent.rs`, `killed_plan.rs`)                             | bringing back overwritten bytes                          |
| Cleaning up        | `partial_files.rs` deletes `.fdash-partial-<jobId>-*` of ended jobs                                            | a file that must be used before it is deleted            |
| Two jobs, one file | `job_rules.rs` `has_room` counts jobs per root                                                                 | a lock on the file                                       |
| Tests of bad disks | `disk_faults.rs` (calls that fail or hang), conformance `fault-cases/`                                         | writes lost or torn by a power cut, a disk that fills up |

Measured on 2026-12-25 (throwaway scripts, generated files; Windows 11 NTFS on one local disk, Linux 6.6 with loop
images; network drives, ReFS, exFAT, ZFS and a real power cut were not tried):

| Question                                                | Result                                                                                          |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Change 4 KiB with a journal, NTFS, 10, 100, 600 MB file | 6 ms for each size; a full copy takes 10, 64 and 389 ms                                         |
| Clone, change and rename                                | XFS and Btrfs 6 to 7 ms; not supported on NTFS, ext4, vfat and overlay                          |
| Clone when the rest of the file moves                   | works for a shift by a multiple of the block (4 KiB), `EINVAL` for any other                    |
| Windows, a program has the file open and shares writing | writing in place works; replacing the file fails unless the program also shares deletion        |
| Windows, a program shares reading only                  | both fail                                                                                       |
| What replacing a file loses on NTFS                     | alternate streams, explicit ACL entries, the file id, the hard link. In place keeps all of them |

## Decision

### 1. One operation that describes the whole new file

`editFile` (`edit-file` in the WIT). It is not a list of writes: it says what the file is afterwards, and the core finds
out what that costs.

| Field      | Content                                                                                                                                                            |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `path`     | an existing regular file; no root, folder, symbolic link or file in a mount                                                                                        |
| `expected` | size and modification time, and `parts`: `{offset, length, sha256}` of old bytes the plugin has read                                                               |
| `pieces`   | the new file in order: `old {offset, length}`, `new {content}`, `zeros {length}`, `file {path, offset, length, sha256}` (bytes of another file, such as a picture) |
| `changes`  | `{label, before, after}` for the preview; text for people, which the core shows as the plugin's word                                                               |
| `keepTime` | keep the modification time; off by default                                                                                                                         |

- `old` pieces stand in ascending order without overlap. Every old byte that is not kept must lie in one of `expected.parts`, so a plugin cannot drop bytes
  that it has not read, and a file that changed is noticed.
- Limits: new bytes per operation `jobs.maxWriteFileBytes` (1 MiB) and 32 MiB per plan (a worker message holds 64 MiB,
  a stored plan is base64); 1,000 pieces and 200 changes per operation, texts of 1,000 characters. More bytes come only through `file` pieces, so
  sound and pictures never travel in a plan.
- The bytes go to the worker on the binary streams that `writeFile` uses. Stored plans keep them, so the format of
  stored plans rises.
- One operation of a plan may edit a file, and no earlier one may write it. It may be renamed or moved later in the
  plan.
- Clients get no bytes: path, changes, old and new size, number of new bytes, `effect` and hard link count.

`editFile` is a new capability of the plugin API and needs no new permission: a plugin's plan can delete files already, and
the preview with its confirmation is the consent. By ADR-0048 a new case of `operation` is breaking for the
plugin API and for HTTP. No version is marked released yet, so if this comes before v0.9.0 the current fingerprints are written
again; afterwards it is plugin API 0.7 and HTTP API 7.

### 2. The core picks the cheapest way

| The kept bytes                                          | File system | Way (`effect`)                                                 | Written             |
| ------------------------------------------------------- | ----------- | -------------------------------------------------------------- | ------------------- |
| stay at their offsets (same size, longer or cut at end) | any         | in place with a journal (`patch`)                              | changed bytes twice |
| move by a multiple of the block                         | can clone   | new file of cloned ranges and new bytes, then rename (`clone`) | changed bytes       |
| move in any other way                                   | any         | full copy, then rename (`rewrite`)                             | the whole file      |

- The root's capabilities say whether cloning works; it is probed once at start (`probes.rs`), and a clone that fails
  later counts as a way that became more expensive (next point).
- The preview groups the files: how many are patched and how many copied, bytes to write, free space needed for the
  largest copy, files with several hard links. The worker computes the way again; if it became more expensive than shown, the file is
  skipped with a warning.
- A plugin keeps copies rare: it leaves padding, grows by multiples of 4 KiB, or puts new data at the end where its
  format allows it. The SDK guide says so.
- `clone` and `rewrite` use a partial file as today, plus a sync of file and folder. They carry over mode, owner,
  ACL, extended attributes, alternate streams and creation time. What cannot be carried is a warning of the job.

### 3. Changing in place is protected by a journal

The journal is a file beside the edited one, `.fdash-undo-<jobId>-<seq>`, with the mode of that file. It is not
called a partial file, because the cleanup would delete the only copy of the old bytes. It lies on the same drive, so an unplugged drive comes back with it.
It holds a version, the job and step, the file's name, identity, old and new size, old time, each range with its old bytes and the hashes of both states, and a checksum at the end.

1. Open the file and lock it (Windows: no sharing of writing; Linux: `flock`, which binds only fdash). Check size,
   time, identity and `expected.parts`.
2. Record the step's intent. Write the journal, sync it and the folder.
3. Append what is new at the end, then overwrite, then set the length. Sync.
4. Read the changed ranges back and compare. Set the time. Sync.
5. Record the step as done, then delete the journal.

| What happens                                | Result                                                                                                                                                             |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Killed or power cut before 3                | the journal is incomplete or the file untouched; the journal is deleted                                                                                            |
| Killed or power cut in 3 or 4               | recovery: everything new, then finish; else write the old bytes back and cut to the old length                                                                     |
| Disk full                                   | the journal and the append come first and fail before anything is overwritten; cut back                                                                            |
| Overwriting fails (copy on write, bad disk) | old bytes back at once; if that fails too, the journal stays and recovery tries again                                                                              |
| Drive gone                                  | the step fails; recovery when the root is there again                                                                                                              |
| File changed since the plan, held or gone   | that file is skipped with a warning, the job goes on                                                                                                               |
| Changed by somebody after the crash         | recovery touches nothing unless identity and size fit and each 512 bytes of the ranges are old or new; else it keeps the journal and names both files in a warning |
| Two jobs, one file                          | the second finds the lock or a journal and skips the file                                                                                                          |
| Cancel                                      | takes effect between two files                                                                                                                                     |

A worker recovers, before partial files are removed: at start, before a resume or retry, when a job ends without a word or is discarded, and when
a root returns. The server keeps the paths of open journals as it does for left partial files.

The limit: a disk or a network share that confirms a sync it did not do can still break a file in a power cut. The documents say so.

### 4. Checked before the write, not after it

The plan defines every byte of the result. The plugin therefore reads the new file with its own reader before it returns the
plan; the SDK gives it a reader over `old`, `new`, `zeros` and `file` pieces. The core compares what it wrote. No plugin code runs while
a journal is open, and no word of a plugin rolls a file back.

A hostile plugin can still write nonsense into files the user confirmed, as it can delete them today. It cannot write outside of the shown
paths, drop bytes it did not read or hide the number of changed bytes.

### 5. Side effects are shown

- **Time.** An edit sets a new modification time. With `keepTime` a backup that compares size and time misses an edit
  of equal size, so the preview warns.
- **Hard links.** In place changes every name of the file; a copy separates them. Files with several links are left
  out unless the user ticks them (a seeded torrent would break either way).

### 6. Undo is an edit

The replaced bytes make an `editFile` that takes the change back. The server could keep them for a limited time and
size. This is a later step and needs its own decision; the format of the operation already allows it.

### Order of work

| Step | Content                                                                        | Usable result                                   |
| ---- | ------------------------------------------------------------------------------ | ----------------------------------------------- |
| 1    | contract, WIT, SDK, validator, preview; `rewrite` with everything carried over | every edit works, by copying (built 2026-12-26) |
| 2    | journal, `patch`, recovery, the crash model below                              | small edits are instant                         |
| 3    | `clone`                                                                        | no copies on XFS, Btrfs and ReFS                |
| 4    | undo                                                                           | an edit can be taken back                       |

Step 2 is released only with its tests: an in-memory disk that loses or tears any choice of writes since the last sync
(property: afterwards the file is the old or the new one, never a mix); a kill before and after each call; a
conformance fault case with a real worker; a full disk, a lost disk, a foreign change, two jobs, and a held file on Windows.

### Amendments while step 1 was built (2026-12-26)

- **No breaking change.** v0.9.0 was released meanwhile, so section 1 would mean plugin API 0.7 and HTTP API 7, and every plugin and
  open client would have to follow. Only plugins send an `operation`, so a new case is an addition for them (0.6.1, capability
  `plan.edit`; capability names have no hyphen). For HTTP an edit is a `writeFile` with the optional field `edit` (6.3.0):
  a client that does not know it shows the write of the file, which is true. The API guard accepts both.
- **Hard links.** A client that does not know `separateHardLinks` (a list of operations in the request that starts the job) cannot tick such a
  file by accident: the core leaves it out.
- **No `effect` yet.** There is one way only. The preview tells `bytesToWrite`; the field comes with the second way.
- **The format of stored plans stays.** An edit is a new type of operation in it, and older plans read as before. An older fdash cannot
  read a job with an edit, which holds for every new operation.
- **The lock on Linux** is `flock` and a read lease, which shows a program that opens the file to write. Neither exists on every
  filesystem.
- **The new version is read back** before the rename, not only synced.
- **An interrupted edit is recognised by the digest of the new file** (safety review). Size, time and checked parts can be the same before and
  after an edit with `keepTime`, so a resumed job could edit twice. The intent is recorded once the new version is complete and before the
  rename, with its SHA-256 and the mark of the old file, synced to the disk. If it cannot be stored, there is no edit. If neither the new nor the old
  file is certain, the file stays as it is, with a warning.
- **Permission to write.** A rename needs only the folder. The core asks whether the user may write the file and leaves it otherwise.
- **Never more access.** A new version whose access list cannot get the entries of the old one does not replace it. An edit leaves the file;
  a `writeFile` is written the older way, with a warning, as before this ADR.
- **The name on the disk stays**, also when the plan writes it in another case.
- **The preview** names the files of `file` pieces and the bytes that the plugin brings, and shows `changes` as what the plugin says.

## Alternatives considered

- **Steps "write at", "append", "truncate" and "whole new stream".** The result is known only after they ran, their order can be
  wrong, and the plugin, not the core, would choose the way. A full stream would send gigabytes through the sandbox.
- **A `pluginOperation` that writes the new file.** It works today, but always copies and always runs the whole file through the plugin.
- **Always copy and rename.** Simplest and safest; 50 GB for a changed title, and it loses links and fails while a player has the file open on Windows.
- **In place without a journal**, as tag editors commonly do (TagLib and mutagen move the rest of the file in place). A kill leaves a broken file.
- **The journal in the data folder.** The worker knows no paths outside of the roots, and a drive moved to another computer would leave its old bytes behind.
- **`fallocate` with `INSERT_RANGE`.** Moves the rest without a copy on ext4 and XFS, in blocks. It is not atomic with the writes around it, and a journal would have to undo it. To look at again if copies on ext4 hurt.
- **`ReplaceFileW` on Windows.** Keeps ACL and streams, but its documentation names failures that leave the file under another name.
- **The plugin confirms after the write, else rollback.** The journal would stay open while foreign code runs, and a plugin
  that hangs would block recovery. The same reader finds the same faults before the write.

## Consequences

- Plugins can change files of any size without a copy in most cases, and the core still knows no format.
- The core gets its first code that destroys old bytes before the new ones are complete. Recovery is the riskiest part.
- `writeFile` over an existing file should carry over the same attributes; step 1 shares that code.
- The operation list in the brief (5.3) and file semantics (7.5) changed with the approval of the owner on 2026-12-26. The words:
  - 5.3, after `writeFile` in `Operation`: `| { type: "editFile"; path: VfsPath; expected: ExpectedFile; pieces: EditPiece[]; changes: EditChange[]; keepTime: boolean } // an existing file, described as a whole (ADR-0049)`
  - 5.3, in `PlanValidator`: "An `editFile` keeps old bytes only in order and without overlap, drops only bytes that lie in its checked parts, stays within
    the limits for new bytes, and is the only operation of the plan that writes the file up to then."
  - 7.5: "**Edit file**: the worker compares the file with what the plan expects (size, time, digests of the parts the plugin read) right before
    it writes. It writes the new version to a partial file beside it with the mode, owner, access list, extended attributes, alternate streams and
    creation time of the old one, syncs it, reads it back and renames it over the old file. A file that changed, is held, read-only or gone stays as it is
    with a warning, and the job goes on. A file with several hard links is left out unless the user chose it. `writeFile` over an existing file
    keeps the same attributes."
- The words "one filesystem mutation (mkdir, copy, ...)" of the glossary get `editFile` too.
- **Undo (ADR-0055)** needs per edit what is not kept today: the replaced old bytes (or the old file under another name), the old size and time, and the mark of
  the new file, which the step's intent has already. Before the rename the old file is still open and whole, so step 4 can take them there.

## Sources

[fsync(2)](https://man7.org/linux/man-pages/man2/fsync.2.html),
[FICLONERANGE](https://man7.org/linux/man-pages/man2/ioctl_ficlone.2.html),
[fallocate(2)](https://man7.org/linux/man-pages/man2/fallocate.2.html),
[ReplaceFileW](https://learn.microsoft.com/en-us/windows/win32/api/winbase/nf-winbase-replacefilew),
[ReFS block cloning](https://learn.microsoft.com/en-us/windows/win32/fileio/block-cloning),
[atomic commit in SQLite](https://www.sqlite.org/atomiccommit.html),
[quick check of rsync](https://download.samba.org/pub/rsync/rsync.1),
[pieces of a torrent](https://www.bittorrent.org/beps/bep_0003.html).
