# ADR-0029: An upload is a job

- **Status:** Accepted (owner decision, decisions-log 2026-12-21)
- **Date:** 2026-12-21

## Context

Until now an upload was a plain HTTP request per file (`PUT /fs/upload`, brief 5.3 "`UploadFile`
... not a job because it is bound to the HTTP request"). The browser looped over the files and
showed "Uploaded N files." at the end. An upload can take long (large files, slow links), but it was
invisible everywhere except in the tab that started it: no chip in the jobs bar, no row in the jobs
list, no progress, no way to cancel it, nothing in the history, and nothing on the user's other
devices. A dropped folder tree was two things: a `folders` plan job, then the uploads.

The owner decided on 2026-12-21 (option B) that an upload is a real server job: shown as a job on
every device, live over the WebSocket, with progress in bytes and files, cancellable with its X from
any device (the server aborts the stream and removes the temporary file), kept in the history
(Clear finished and retention apply), one job per user action.

## Decision

**Job kind.** `JobKind` gains `"upload"`; its label is `{ kind: "upload", items, target }` (the
top-level names of what is uploaded, files first, then folders; at most two names and the count).
Its progress is `{ phase: "working", bytesDone, bytesTotal, itemsDone, itemsTotal }` with the
declared sizes and the number of files. One user action is one job: the Upload command's files,
a drop (files and whole folder trees, empty folders too) and the files shared by another app
(share target) each create exactly one job.

**Byte flow.** The bytes stay where they are: in the browser. The server never fetches them, it
receives them as before, streamed per brief 12 rule 1:

1. `POST /jobs/upload { targetDir, files: [{ path, size }], folders, conflictPolicy }` (JSON,
   mutating, idempotent by key). `path` is the file's segments below `targetDir` (one segment for
   a plain file, more for a file inside a dropped folder). The use case `CreateUploadJob` checks
   access and the limits, stats what is needed, creates the new folders itself and creates the job
   as `running`. It answers `{ outcome: "started", job }`.
2. `PUT /jobs/:id/files/:index` with the file's raw bytes, one file after the other, in the order of
   `files`. The use case `SendUploadFile` streams the body through the existing `UploadFile` use
   case: to a temporary `.fdash-upload-<id>` name in the folder, renamed to the final name only when
   complete. It answers the job after the file.

The upload has no worker process. Brief 4 rule 3 ("every long or risky operation is a job in its
own OS process") is kept in spirit: the server's work is streaming a request body to disk, which it
already did for uploads (brief 12 rule 1 allows the server to stream uploads); moving that into a
worker would only add a second copy of every byte over IPC.

**Coordinator without a worker.** `JobCoordinator` owns all job state (ADR-0007), so it owns upload
jobs too, through a new port `UploadScheduler` (`startUpload`, `beginFile`, `fileProgress`,
`endFile`, `expireStalledUploads`), implemented by `UploadJobs` in `application/jobs` and run on the
coordinator's serial chain. It keeps a running upload in memory (its files, the next index, the
file in flight and its abort), saves every state change before publishing it (`JobSaver`), and
throttles `job.progress` to one event per 250 ms per job. Upload jobs never enter the worker lanes
or the queue: they do not count against `maxConcurrentJobs` and are never `queued` for long.

**Existing names: asked before the job starts.** With `conflictPolicy: "ask"` the create call stats
every target name first; if any exists it answers `{ outcome: "exists", files: [indexes] }` and
creates nothing. The browser asks the same question as before (Skip, Keep both, Overwrite, one
choice for all), then creates the job with `overwrite` or `rename`, leaving skipped files out. The
alternative, a `waitingInput` question inside a running job, was rejected: the bytes are in the
browser, so the job would have to hold an HTTP request open for a human answer (timeouts, proxies);
an answer given on another device would leave the sending browser waiting with no way to continue;
and the server can stat all names cheaply before any byte moves. A name that appears after the
check fails that file with `ALREADY_EXISTS` (no overwrite without consent).

**Folders.** The server creates the upload's new folders itself, inside `CreateUploadJob`, before
the job starts, with an access check per folder, through the VFS mutation primitives the brief
reserves for "the job runtime and uploads" (brief 5.3). This is a deviation from "the server never
does bulk file I/O": a dropped tree with thousands of folders is thousands of `mkdir` calls in the
server process. It replaces the separate `folders` plan job a drop created before, so a drop is one
job. A file where a dropped folder goes is refused with `ALREADY_EXISTS` before anything is created.

**Cancel.** `POST /jobs/:id/cancel` (any device): the job moves to `cancelling`; if a file is in
flight its stream is aborted, `UploadFile` removes the temporary file, and the job ends
`cancelled`; between files it ends `cancelled` at once. Every later `PUT` for the job answers
`INVALID_TRANSITION`. The sending browser listens to `job.updated` and `job.removed` for its job
and aborts its request when the job is no longer `running`, so it stops sending at once. Files
completed before the cancel stay (as with a cancelled copy).

**Failures.** A file that fails (no space, a name that appeared meanwhile, a permission error)
fails the job with that error; the remaining files are not sent. A request that ends before its
body is complete (tab closed, network gone) fails the job with `UPLOAD_INTERRUPTED`
(`details.reason: "clientGone"`). An upload with no file in flight and no activity for
`UPLOAD_IDLE_MS` (10 minutes) is failed by the maintenance pass (`reason: "stalled"`), so a browser
that vanished between files does not leave a running job behind.

**Server restart.** An upload cannot be resumed: its bytes are in a browser that may be gone. At
startup recovery settles every active upload job as `failed` with `UPLOAD_INTERRUPTED`
(`reason: "serverRestarted"`), not `interrupted` (which would offer a resume). Temporary
`.fdash-upload-*` files left behind by a crash are removed by the existing sweep of `UploadFile`
(the next upload into that folder removes stale ones, older than `STALE_UPLOAD_MS`).

**Idempotency.** The create call is a mutating JSON route and uses the transport's
`IdempotencyCache` (ADR-0017): a repeat with the same key returns the same job. `startUpload` is
itself idempotent by job id. A file `PUT` is naturally idempotent by index: a file the job already
received answers `received` with the job and does not write again, also after the job ended; a
file out of order or one already in flight is `VALIDATION_ERROR`.

**Limits and security.** Each file's declared size is checked against `uploads.maxFileMegabytes`
before the job starts (`VALIDATION_ERROR` with `reason: "tooLarge"`), and the stream is cut at the
limit as before. At most `MAX_UPLOAD_ITEMS` (50,000) files plus folders per job. Every path segment
is validated as a name (`..`, `.`, separators and empty segments are refused). Writable roots only
(`ROOT_READ_ONLY`), the target must be a directory, access is checked in both use cases (deny-all
probes in `access.test.ts`), and both routes require the CSRF header. A job belongs to its owner:
another user's `PUT` gets `NOT_FOUND`.

**Contracts and storage.** API 2.2.0 (new routes `POST /jobs/upload` and
`PUT /jobs/:id/files/:index`, job kind `upload`, label kind `upload`, error code
`UPLOAD_INTERRUPTED`); WebSocket `job.updated` payload version 4 (its job may be an upload). The
stored job label format goes to version 2 (identity migration: version 1 labels are unchanged);
the SQLite `kind` column is free text, so no SQL migration. The list of files lives in memory only
while the upload runs; the stored job keeps its label and progress.

The old `PUT /fs/upload` stays for now; the web app no longer uses it.

## Alternatives considered

- **A client-only job**: the browser shows its own uploads as jobs, the server keeps uploading file
  by file. Not chosen: other devices would not see it, it could not be cancelled from elsewhere, it
  would not be in the history, and a second, browser-side job model would grow next to the real one.
- **A worker process that pulls the bytes**: the server would have to pass every byte to a worker
  over IPC (ADR-0014 binary streams) for no isolation gain; streaming a request body to disk is
  what the server already does.
- **Resumable uploads (tus, or chunked `PUT`s with offsets)**: an interrupted upload could go on
  after a reconnect or a restart. Left for after the release: it needs chunk bookkeeping on disk,
  a resume protocol and cleanup of abandoned chunks; v1 marks such a job failed instead.
- **Ask about existing names inside the running job (`waitingInput`)**: see Decision.

## Consequences

- Uploads show in the jobs bar and the jobs list on every device, with progress, X and history; the
  "N files uploaded" notice is gone (a finished upload is announced like any job: "Done: Upload ...").
- A drop is one job instead of a folders job plus uploads.
- The server creates folders for uploads itself (see Decision); a very large dropped tree costs
  server time before the job starts.
- One file's failure fails the whole upload; files already written stay.
- The browser sends files one after another, not in parallel; one upload runs per browser tab at a
  time (as before).
- To do later: resumable uploads; removing `PUT /fs/upload` once no client uses it.
