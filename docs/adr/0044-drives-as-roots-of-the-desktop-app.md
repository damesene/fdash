# ADR-0044: The desktop app shows the drives of the machine as roots

- **Status:** Proposed
- **Date:** 2026-12-24

## Context

The desktop app took its roots only from `fdash.yaml`, and the first start writes one with the home folder.
The owner tried the app and saw nothing else: the other drives needed an edit by hand. A server is different.
There the configured roots are the border of what a browser may reach, so nothing may be added to them.

Roots were fixed for the life of the process, but a drive comes and goes. The id of a root is part of every stored
path (tabs, bookmarks, jobs). A drive can also be there and not answer: an empty card reader, or a network drive
whose server is off.

## Decision

- **Only the desktop core** adds roots, after the configured ones: on Windows a root for each drive letter, on Linux
  one for the whole tree (`filesystem`, `/`), where every disk is mounted anyway. `desktop.drives = false` in
  `fdash.toml` switches them off. A server passes no drives, whatever its file says.
- **The id is the letter**: `C:\Users` is `/c/Users`. The label is the letter. The name of the volume is a field of its own
  (`volumeName`, amendment 2026-12-25).
- **Every letter is a known root, always**; only the list of roots tells which drives are there. So a stored path
  resolves without the drive, its calls fail with `IO_ERROR` and the reason `rootMissing`, which the app says in
  words, and they work again as soon as the drive is back.
- **No polling.** `RootRegistry.list` asks the system each time. The app already lists the roots and the
  shown folders again when its window gets the focus back.
- **A drive is asked on a thread of its own**, and all together have 1 s. One that is late is shown with what was known
  before, at first its letter, and is not asked again until it has answered. No listing waits for it until it was quick
  again, so its answer shows in the one after: until then a changed disk has the name of the one before. An empty drive is not shown. The
  start asks none.
- **Nothing is written to a drive** to find out what it can do, unlike to a configured writable root: the system tells
  whether it is read-only and can hold links, the rest is what Windows usually does.
- **A configured root with the id or the path of a drive stands for it**, so it can be read-only or have another name.
  `D:/`, `d:\` and `\\?\D:\` are one path here.
  The configured root `d` for `D:\Media` therefore hides drive D; another id shows both.
- **A job is for the disk that was in the drive when it was made.** A job names its roots by id, so a job "delete
  `/e/DCIM`" that is still queued would delete from the next card in E:, also by itself after a restart. So a job keeps the
  number of the disk in each drive its plan touches (`Job.disks`, stored in `plan_json`), and its worker gets it with the root.
  The worker compares it each time it opens the folder of the root, so before every call on files, and refuses with
  `IO_ERROR` and the reason `otherDisk`. This also covers a disk that is changed while the job runs. The server compares
  nothing when a job starts: a drive that needs seconds to wake up delays only its own job.
  - The refused job is `Failed`. Retry starts it again for the same disk, with the steps it had already done, so connecting
    the right disk and pressing Retry goes on. That is also so after a Resume or an answer with the wrong disk. A Retry with the
    wrong disk still in the drive is refused with `otherDisk` at once: the server would look there for what is left to do.
  - The number is the serial number of the volume in what Windows tells about an open folder, for the server and the worker.
    Only drives on Windows have one: device numbers on Linux and in Docker change with a mount and would refuse healthy jobs.
    A configured root that is a whole drive has it too, one that is a folder on a drive has not.
  - The server asks for it when the plan is confirmed, not when it is made: a disk changed while the preview is open is
    not noticed. A drive has 1 s to answer a question asked for this job. If it does not, the job is not protected: an
    earlier answer never counts, since another card may be in the reader by now.
  - Some virtual drives may have a new number at each mount: their jobs are refused after a new mount and have to be made
    again. Two cloned disks have one number and are not told apart.
- The port is `Drives` (application), its adapter `SystemDrives`; the system calls are in `fdash-os`.

`home` lies inside `C:\`. Overlapping roots were allowed before ([file-jobs.md](../architecture/file-jobs.md)): items are
compared by identity, and a move between the two is a rename. Three things changed for roots as large as a disk or a tree:

- The free-space check asks the folder that gets the bytes, since another disk may be mounted there.
- Two roots on different disks may still show one disk, such as `/` and a home folder on a disk of its own. So between
  two roots the nearest folders above the two items that are there decide whether a move is a rename, not the roots.
- The folder of a root that is missing is no `NOT_FOUND` any more. The clean-up after a killed worker took that for "the
  partial file is gone" and forgot files on a drive that was only unplugged.

## Amendment 2026-12-25: the volume name is a description

Owner decision. The label was `D: data`, so tabs, paths and titles carried a name that is only a description, and in the
list of drives nobody could tell it from the name.

- The label of a root is `D:`. The volume name is the optional field `volumeName` of the root in the HTTP API, left out
  when the volume has none. Configured roots, mounts and the one root on Linux have none.
- Every list of roots (the overview in a panel, the places, the folder picker) shows it after the name in the muted colour
  and cuts it first when there is no room. A row is read as "D:, data".
- Tabs, path rows, window titles, dialogs and messages have the label alone. Lists are sorted by the label; the filter
  also finds the volume name.
- Plugins see root ids, never labels, so nothing changes for them.

## Alternatives considered

- **Writing the drives into the first `fdash.yaml`.** It would not help an existing file, nor a drive plugged in later.
- **A message of the system for each change (`WM_DEVICECHANGE`).** It needs a window or a service handle in the core and
  a new event for the app. It would show a drive while fdash is in front, which the focus does not.
- **Roots only for drives that are there.** Then an unknown id could be a typing error or an unplugged drive, and a tab
  would fail until somebody lists the roots.
- **An id from the volume's serial number.** It follows a stick to another letter, but makes unreadable paths.

## Consequences

- **A folder that is configured as read-only can be written through its drive.** With `id: media`, `path: D:\Media` and
  `writable: false`, the same folder is also `/d/Media`, and that is writable. `writable` never was a protection of the
  files, only of what fdash does under that root, but before this decision there was no second way. Who needs it makes
  the whole drive read-only (a root with the path `D:\`) or switches the drives off.
- **A plugin with `fs: read` can read every connected drive**, no longer only the home folder.
- A drive plugged in while fdash has the focus appears after the next return to the window, or a reload.
- Another stick at the same letter answers to the same stored paths. Tabs and bookmarks show what is there, and a copied or
  cut item is looked for on the disk that is there when it is pasted. Uploads, downloads and plugin tasks do
  not compare disks: the first two never outlive a restart, and a task changes no files itself.
- Links can be made on a drive only when a configured root showed that this user may make them at all.
- `jobs.maxConcurrentPerRoot` counts per root, so `home` and `c` each have their own limit on one disk.
- On Linux a move between two disks inside `/` finds out at the rename that it must copy, and a folder like `/proc` can be
  opened. Free space is checked for the first target folder of each root in a plan, so
  a plan that writes to several disks inside `/` can miss a full one or be refused for the wrong one.
- A volume mounted in a folder without a letter is reached through that folder.
