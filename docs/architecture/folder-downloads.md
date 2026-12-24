# Downloads of folders and selections (ADR-0033)

Part of the [architecture overview](../architecture.md).

A folder or several items download as one file that a plugin's operation packs while the browser
receives it; nothing is written to disk and the core has no archive code. A manifest operation
with `output: "file"` may declare the role `download: { label, extension, mime }` (with the
capability `operation.download`); `GET /plugins` lists the enabled roles as `PluginDto.downloads`.

- `POST /jobs/download { sources, pluginId, operationId }`: `CreateDownloadJob` checks read access
  to each source, the role (an enabled plugin's operation), that the sources exist and share a
  folder, names the file (domain `downloadFileName`: the item, or the folder of several, plus the
  extension) and hands the job to the `DownloadScheduler` port. The `JobCoordinator`
  (`jobs/download-jobs.ts`) keeps it `queued` and unclaimed: no worker yet.
- `GET /jobs/:id/download` (`routes/download-job-routes.ts`): `OpenDownload` claims the job once for
  its owner, the coordinator queues it (lane and roots from its plan of one `pluginOperation`) and
  the response waits for the first bytes, then streams with the declared MIME type, an attachment
  disposition and no length. The response closing early cancels the job.
- The worker (`rust/crates/job-runtime/src/plugin_sandbox/download_job.rs`) runs the operation in a plugin sandbox with the
  output kind `download`: one output, the file name only (`outputs.begin` once, `outputs.mkdir`
  refused). It opens a binary stream to the server, announced by the worker message
  `download { stream }` (worker protocol 5); `SupervisedWorker` hands it to the coordinator as the
  `WorkerEvent` `download`, which gives it to the waiting response. Progress counts the input bytes
  the plugin read.
- Unclaimed downloads fail after `DOWNLOAD_CLAIM_MS` (2 minutes) in the maintenance pass, and a
  restart fails active and queued ones, both with `DOWNLOAD_INTERRUPTED`; a download is never
  resumed or retried.
- The web side is the feature module `folder-download` ([Features are modules](modules.md)). The core's
  Download (`entry.download`, `/fs/content`) applies to exactly one file and is listed only then
  (`LISTED_ONLY_WHEN_ENABLED`, which also takes module entries marked `onlyWhenEnabled`).
