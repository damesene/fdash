# ADR-0033: Folder and selection download through a plugin's pack operation

- **Status:** Accepted (decided by the owner 2026-12-21)
- **Date:** 2026-12-22

## Context

A single file downloads through `GET /fs/content` with `Content-Disposition: attachment`; the
server streams the file. A folder, or a selection of several items, cannot be downloaded: a
browser receives one file per response, so the items have to be packed into one archive on the
way. The owner wants this as part of the first release (STATUS queue item 5) and decided the
design on 2026-12-21:

- It is a job like an upload job (ADR-0029): shown on the jobs bar with progress and an X to
  cancel. The server streams the bytes to the browser; nothing is written to disk. Closing or
  aborting the download in the browser cancels the job.
- The core has no zip code. Packing is a plugin's operation (the built-in zip plugin's `pack`
  already streams an archive while it reads its inputs); the core finds it by a declared role,
  never by a plugin id.
- Without a plugin offering the role, Download is hidden on a folder and on a selection with a
  folder or several items; with one it is a plain "Download"; with several, "Download as…"
  chooses the plugin, with a default, like viewers with "Open with…" (L5).
- The architecture holds: bulk I/O and plugin code run in a worker and its plugin sandbox, not
  in the server (principles 3 and 15); bytes cross process links only on binary streams, never in
  JSON messages; every use case checks access (ADR-0016).

## Decision

**The role.** A manifest operation may declare `download: { label, extension, mime }` (only an
operation with `output: "file"`): it packs its inputs into one file of that type, suitable to send
to a browser. The plugin must name the capability `operation.download` in `capabilities.requires`
or `uses`; the manifest check refuses a `download` without it. `GET /plugins` lists the roles of
enabled plugins as `downloads: [{ operationId, label, extension, mime }]` (API 4.3.0). Clients and
the core pick operations by this role only.

**The plugin interface.** WIT package `fdash:plugin@0.3.0`: `operations.output-kind` gains
`download`. For it the core passes exactly one output whose `root-id` is empty, with no mount steps
and the archive's file name as its only segment ("outputs are only the file name"); the plugin
writes it with `outputs.begin` exactly like a file output, and `outputs.mkdir` is refused. The host
offers the capability `operation.download` in the sandbox context of jobs. A plugin's pack
operation needs no change to serve downloads: the built-in zip plugin's `pack` runs unchanged, only
its manifest gains the role (and `uses: ["operation.download"]`). Plugin SDK 0.3.0 (the generated
types; no new API); the host implements SDK lines 0.3, 0.2 and 0.1. A plugin of an older line
never declares the role, so it never gets the new output kind.

**The job.** `JobKind` gains `download`. A download job holds a plan of one `pluginOperation` (the
chosen plugin's operation, the selection as `inputs`, no declared outputs) and the label
`{ kind: "download", items, fileName }`; its file name and MIME type live in memory while it runs.
The file name is the one item's name, or the name of the folder holding several items, plus the
declared extension (`photos` becomes `photos.zip`).

1. `POST /jobs/download { sources, pluginId, operationId }` (JSON, mutating, idempotent by key):
   the use case `CreateDownloadJob` checks read access to every source, that the sources exist and
   share one folder, and that the plugin is enabled and declares the operation with the role, then
   creates the job as `queued`. The coordinator keeps it aside, unclaimed: no worker starts yet.
2. `GET /jobs/:id/download`: the use case `OpenDownload` checks the owner and claims the job once;
   the coordinator queues it in the normal lane (counted against the per-root limits of its
   sources). The response waits for the first bytes, then sends `200` with the declared MIME type
   and `Content-Disposition: attachment; filename=...` (no length: the size is known only at the
   end) and streams the rest with backpressure.

**The byte path.** The worker runs the operation in a plugin sandbox (ADR-0013) as for any plan
job: the sandbox reads the inputs through the worker (`files.*`), streams its output to the worker
(`bytes.open`, `outputs.begin`), and the worker forwards it on a binary stream of its own link to
the server, announced by the worker message `download { stream }` (worker protocol 5). The server
hands that stream to the HTTP response. Two binary stream hops, no disk, no base64, no JSON with
content (ADR-0014). Progress counts the bytes the plugin read from its inputs against the totals the
plugin reports, so the bar reaches the end whatever the compression.

**Cancel and failure.** The X (from any device) cancels the job like any running job: the worker
is told to stop, the sandbox is killed and the stream aborts, so the server ends the response
without its final chunk and the browser shows the download as failed. The browser closing or
cancelling the download ends the response early; the server then cancels the job. A plugin
failure fails the job with the plugin's error and aborts the response the same way. A download
not claimed within `DOWNLOAD_CLAIM_MS` (2 minutes) fails in the maintenance pass with
`DOWNLOAD_INTERRUPTED` (`reason: "notFetched"`). A server
restart fails active and queued downloads with `DOWNLOAD_INTERRUPTED` (`reason:
"serverRestarted"`): their browser request is gone, so they cannot be resumed, and Retry does not
apply (it runs plan jobs only).

**Contracts.** API 4.3.0: routes `POST /jobs/download` and `GET /jobs/:id/download`, job kind
`download`, label kind `download`, error code `DOWNLOAD_INTERRUPTED`, `PluginDto.downloads`,
manifest `operations[].download`; WebSocket `job.updated` payload version 5. Stored job label
format 3 (identity migration from 2). Worker protocol 5: message `download`, worker job kind
`download`, operation output kind `download` in the plugin code a worker gets.

**The web.** Folder download is an optional feature on core APIs, so it is the feature module
`folder-download` (ADR-0031) in web-core and apps/web, with its per-user default in the generic
store (`defineUserData`, ADR-0032). Its commands: "Download" for a folder or several items (the
default format: the user's remembered choice, else a third-party plugin before a built-in one,
then by plugin id), and "Download as…" when two or more formats exist, a dialog listing them with
"Always use" to remember the default. The core's Download keeps serving one file through
`/fs/content`; it is now listed (menus, the phone's More) only where it applies, exactly one file,
so a folder or a selection never shows two "Download" items. Without a format the module's
commands do not apply and are not listed either.

## Alternatives considered

- **Zip in the core**: a small store-mode zip writer in the worker would have no plugin round trip.
  Rejected by the owner: archive formats are plugin work (brief 8.12), the zip plugin already packs
  streamingly, other formats (tar, 7z) would each need core code, and the core would then carry a
  second zip writer next to the plugin's.
- **A temporary file on the server**: pack into a temporary file with an ordinary plan job, then
  download it as a file. Simple and resumable, but it writes the whole archive to disk first (time
  and space, at worst the size of the folder), the download starts only after packing, the file
  must be found and removed afterwards (also after crashes), and a root may be read-only; the
  server's disk is not the place for a copy of a large folder.
- **This design**: a job that streams the plugin's operation output through the worker to the
  HTTP response. Chosen: nothing on disk, the download starts at once, the core stays
  format-agnostic, plugin code stays in the sandbox and bytes stay on binary streams.

## Consequences

- Any plugin can offer a download format by declaring the role on a file-output operation; the
  zip plugin offers `.zip` without code changes.
- A download job cannot be resumed or retried: a restart or a lost connection ends it, the user
  starts it again. Its size is unknown until it ends, so the browser shows no total.
- The worker carries a second kind of plugin operation output (a stream to the server); its
  `outputs.*` scope for downloads allows exactly the one named file.
- Throughput depends on the plugin: the zip plugin deflates every file, which costs more CPU than
  the streams; the measured figures are below.

## Measured throughput

Measured 2026-12-22 on the development container (3 CPU cores, 10 GB RAM, files on local disk),
the server, worker and plugin host running from TypeScript sources as in `pnpm dev`:

- **Store mode** (bytes passed through unchanged): the test plugin `concat` of
  `apps/server/src/plugins/plugin-downloads.process.test.ts` writes its inputs' bytes as they come
  (`FDASH_DOWNLOAD_MEASURE_MB=1024`, two runs). First byte after 830 to 845 ms (worker and sandbox
  start), then 260 to 267 MiB/s while streaming, 214 to 219 MiB/s over the whole request. 512 MiB:
  191 MiB/s overall; the default 16 MiB of the test: 18 MiB/s overall, all start-up. Not slow:
  the two binary stream hops (sandbox to worker, worker to server) add little over a plain read.
- **The zip plugin's `pack`** (deflate, CRC-32), timed with `curl` against a server started like the
  e2e one: 512 MiB of random bytes (incompressible) in 16.4 s, 31 MiB/s; 512 MiB of a repeating
  pattern (2 MB archive) in 3.8 s, 134 MiB/s of input. First byte after about 570 ms.

The zip download is CPU bound in the plugin: deflate (`CompressionStream("deflate-raw")`, level
fixed by the runtime) on incompressible data, plus the plugin's CRC-32 in JavaScript. Photos and
videos, the usual content of a file manager's folders, are already compressed, so a folder of them
downloads at about 30 MiB/s, slower than a fast network. The streams themselves are not the
bottleneck. Storing entries whose type is already compressed (by extension, or when a first block
does not shrink) would bring such folders close to the store-mode figure; that is a change of the
zip plugin, not of the core (open question OQ-10). Decided 2026-12-22: archive-zip 1.3.1 stores
entries by extension (OQ-10 option A).
