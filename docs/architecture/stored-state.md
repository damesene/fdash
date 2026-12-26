# Stored state

Part of the [architecture overview](../architecture.md).

Every stored JSON format has a `schemaVersion` and migrations (`VersionedFormat`, ADR-0018);
`fdash.toml` has `version = 1`. User settings carry a revision, and a stale change fails with
`CONFLICT` (ADR-0019). Per user, they live in `/config/users/<userId>/settings.json`; an invalid
file stops startup. That file has only what was chosen: `values` for every device and in `sets.phone` what differs on a phone (ADR-0053),
each field on its own and a module's as `<module>.<name>`; defaults come from the contracts (`USER_SETTINGS_DEFAULTS`) with the answer, and a
module's value it no longer takes is left out there. Plugin settings have the same form, and `SettingsDocument` (`fdash-application`) changes both. Features keep per-user data in the generic store (ADR-0032): each declares a key with
`defineUserData` (contracts `modules/<name>/`, one line in `USER_DATA_REGISTRY`), a `document` (one
value, one revision) or a `collection` (items by id, a revision per item from a counter of the
file, `maxItems`). `JsonUserDataStore` keeps `/config/users/<userId>/<key>.json` (envelope
`{ schemaVersion, revision, value }`, atomic writes, one operation per user and key at a time);
until v1 a file of an older `schemaVersion` is moved aside to `<key>.json.old` with a warning and the
feature starts empty, a file of an undeclared key is reported at startup and kept. Use cases
`GetUserData`, `SaveUserDocument`, `SaveUserDataItem`, `DeleteUserDataItem`; routes
`/me/data/:key[/:id]`, the transport checks values with the key's schema and size limit; event
`userData.changed`. In the browser web-core `user-data/user-data-client.ts` checks answers and
reapplies a document change after a `CONFLICT`; `ModuleHost.userData` gives a module its document or
collection (`UserDocument`, `UserCollection`, query key `["userData", key]`).

What is known about plugins is in `/config/plugins/state.json` (version 2: the status of each plugin and the repository it came from; version 1
is read) and `/config/plugins/repositories.json` (the last index of each plugin repository with its `ETag` and age, ADR-0047). The second is
only a copy: when it cannot be read, fdash logs a warning and goes on without it.

Clipboard drafts are jobs with status `draft` in SQLite (at most 50,000 sources, a cut
only on writable roots) and expire after `jobs.draftExpiryHours`: `Maintenance` asks the
`JobCoordinator` (`expire_drafts`), which removes them on its chain and publishes `job.removed`;
its `prune` removes finished jobs only. Interrupted jobs that cannot be decoded are
`notResumable`. A resumed job that waits for the startup cleanup stays `running` with
`progress.waiting` set (live only, never stored).

**Recorded steps of a resumed job** (F-07): The job repository's `recorded_steps`
returns one page of steps that ended or began (with what they were about to do;
[File jobs](file-jobs.md)), ascending by ref, by keyset (`ref > after`); SQLite reads it from the
partial index `job_steps_recorded` (schema version 8), so a page costs the same however many pages
came before. The application hands the pool a `RecordedStepSource`: `StoredSteps`
(`NoRecordedSteps` for a first run), and the pool's `RecordedStepPager` reads a page only when it sends it, the first with `start`, the others when the
worker asks (`nextRecordedSteps`). A page that cannot be read fails the job (`result` with the
error, then the worker is killed). `RetryJob` walks the steps of whole operations page by page (`for_each_recorded_operation`).
The server therefore never holds all steps of a job at once; the worker keeps them as a map while
it runs. The column `intent_json` is a versioned format (`step_intent_codec.rs`); an intent that
cannot be read proves nothing.

**Records for a later undo** (ADR-0055, schema version 12, which keeps the history): `job_steps` has `ending` and `made_json`, and
keeps `intent_json` of a done step (what they mean: [File jobs](file-jobs.md)); the query of `recorded_steps` hides the latter from a
resume. The table `job_folders` holds the folders a job made (`made_json`) or removed (none), by operation and path. `jobs.marked` says
that the job ran with these records (0 for older rows), `jobs.undoes` names the job an undo takes back; nothing sets it yet. A retry copies steps
and folders in the same parts and inherits both columns. All of it is removed with the job. Only `ended_steps` and `folders` of
`SqliteJobRepository` read it, for tests until undo is built.

**Names a target root cannot store** (G45): `RootCapabilities.nameRules` (domain `NameRules`:
`charset` `posix` or `windows`, `requiresUtf8`, `maxLength`; API 5.6 `RootDto`, worker protocol 9)
says which names a root takes. `LocalRootRegistry` starts from the platform
(Linux POSIX without a UTF-8 requirement, Windows rules on Windows), probes
writable roots in their probe folder (`probes.rs`: a name with `<` and `?`, one that is not
UTF-8), and a root configured with `windowsNames: true` gets the Windows character rules whatever
the probe found (a read-only root, a share that maps characters; in `FDASH_ROOTS` the suffix
`:rw:windows`), its UTF-8 requirement and length staying as the platform and probe say.
Mounts have no rules. In the worker,
`target_names.rs` (`fdash-job-runtime`) checks every name a copy or move would write during the scan phase,
before any byte is written: a refused name becomes the question `invalidName` (source, target,
`problem`, `suggestedName` from domain `safe_name`; contracts `InvalidNameQuestionSchema`, API 5.5,
`job.updated` v7), answered like a conflict with `skip` or `rename` and optionally for all; the user
cancels the job to stop it. A skipped folder is not scanned further. The execution asks the same
`target_names.rs` again and gets the recorded answers, so it never asks twice; names are never changed
without an answer and never normalised. Names a plan gives itself (`mkdir`, `rename`, `writeFile`,
a plugin operation's declared outputs) fail the job with `INVALID_NAME` (details `problem`,
`suggestedName`) in the scan. A file or folder a plugin operation writes below its output (unpacking)
is asked about when the plugin names it: what is below a renamed folder goes into it, what is below a
skipped one is not written. That answer is recorded as a step of the folder, so a resumed job does not
ask again; other answers are not stored: a resumed job asks again for the names it has not written yet.
An upload (ADR-0029, no waiting jobs) is
refused by `CreateUploadJob` with `INVALID_NAME` before anything is created, a single file sent
with `PUT /fs/upload` by `UploadFile` likewise (M6-24). The Windows device names (`CON`, `PRN`,
`AUX`, `NUL`, `COM0` to `COM9`, `LPT0` to `LPT9` and the superscript digits, with any extension)
are one domain rule, `is_windows_device_name`, used by `NameRules` and by the adapter's
`platform_names.rs` alike. The web shows the question in
`InvalidNameDialog` (Skip, Use suggested name, Cancel job, apply to all).

**Retry of a failed job** (owner decision 2026-12-21): `failed` stays terminal. `RetryJob`
(`POST /jobs/:id/retry`, API 1.1) builds a new plan job from the failed job's plan (domain
`job_retry.rs`: `build_retry_plan`, the whole plan under a new id, with the conflict
policy the user chose), checks the operations
that have not ended like a submitted plan (a plugin plan whose plugin or inputs are gone fails with
the reason) and hands the job to `JobScheduler.retry`. That stores it as `interrupted` with a
`notResumable` reason, copies the steps of the failed job to it in transactions of 5,000, marks the
failed job `retriedAs` (column `retried_as`, SQLite schema version 4) and queues the new one on its
chain, so a stop in between never leaves a retry that would run without its records. What it does with
the steps: [File jobs](file-jobs.md). A retried job answers its retry again (idempotent per job). Only plan
jobs are retried; a failed plugin task is removed and started again from its command. The web
app's Retry is the feature module `retry` ([Features are modules](modules.md)); the route stays a core API. The failed
job stays in the history ("Failed: ...; retried"); the jobs bar shows only the retry.

**Job labels** (owner decision 2026-12-21): the core never sends a finished sentence for a job.
`Job.label` is a domain `JobLabel` (`job_label.rs`): `copy` or `move` (items, `target?`, absent while
a clipboard draft waits; a cut draft is a `move`), `delete`, `rename` (`newName`), `newFolder`
(`target`), `plugin` (`pluginId`, `commandId?`, `title`: the plugin's own wording, else its
command's manifest title, and `items?`: the selection when the title does not name it) and `text`
(a job stored before, with its old text). Items are the first `MAX_LABEL_NAMES` (2) entry names and
the count. `plan_label` derives it from a plan (a core plan by its operations, a plugin plan by its
title), `draft_label` from a clipboard draft; a pasted clipboard draft is relabelled with its target, a
plan template keeps its label and a retry keeps its failed job's. On the wire it is
`JobLabelSchema` (API 2.0.0, `job.updated` payload version 3; names as path segments, the target as
a structured path); in SQLite the column `label_json` (schema version 5, format `job-label`), with
the old text column `label` kept for rows written before, which read as `text`. The web renders it
in one place, web-core `jobs/job-label.ts`: `jobLabelShort` ("Copy · a.txt", "Copy · a.txt, b.txt",
"Copy · 12 items", "Unpack backup.zip") for chips and the first line of a jobs list row, and
`jobLabelLong` (`Copy "a.txt" to /work/dst`; the short form while there is no target) for
accessible names, tooltips, the row's second line, outcome cards and status messages, with words
from `jobLabel.*` (apps/web `features/jobs/job-label-text.ts` passes i18next's `t`).

**Clear finished** (owner decision 2026-12-21): `ClearFinishedJobs` (`POST /jobs/clear-finished`,
API 1.3) removes the user's `succeeded` and `cancelled` jobs through `JobScheduler.discard`, each
with `job.removed`, after asking the `AccessPolicy` (`control`) for each; failed, interrupted,
draft and unfinished jobs stay. It answers how many it removed; a repeat removes nothing more.
The web app's button and command are the feature module `clear-finished` ([Features are modules](modules.md)); the route stays a core API.

**Jobs that wait for Start** (ADR-0027, owner decisions 2026-12-21): a job with status `draft`
holds a `JobDraft`, a union on `kind`: a clipboard draft (`transfer`: Copy or Cut, brief 11.5) or a
plugin's plan template (`planTemplate`: the plugin's operations with fixed inputs and outputs named
below the folder chosen at Start; domain `plan_template.rs`). A plugin command answers
`create-draft(plan-template)` (WIT 0.2, SDK `actions.createDraft`, capability `jobs.drafts`, which
`InvokePluginCommand` requires of the plugin); `create_template_draft` checks that the operations
are the plugin's own and the inputs readable and present, and stores the job as a draft (command
outcome `draft`). `StartDraft` (`POST /jobs/drafts/:id/start`, API 1.2, idempotent) starts any
waiting job into `targetDir`: a clipboard draft like a paste (`ask` unless told otherwise), a
template as its plugin's plan (`materialize_template`) checked like any submitted plan
(`checked_plan`) and run at once with its own conflict policy, the draft itself becoming the job
(`consume_draft`, as for a pasted clipboard draft: every draft, copy, cut or template, is
used up by its first paste or Start and keeps its id, owner decision 2026-12-21, API 2.1.0). Templates expire, are discarded and are listed
like clipboard drafts; the stored `draft_json` (format 2) carries `kind`, and `job.updated` is
payload version 2. In the web, `jobs/waiting-jobs.ts` lists every waiting job; `job.start` (through
`/start`) and `job.discard` act on any of them, while `clipboardDrafts` and Ctrl+V see only
clipboard drafts. The zip plugin's "Unpack" is the first such command.

## Settings in the web app

What the window shows is in [Settings](settings.md).

The core answers the user's settings as two sets, Everywhere (`settings`) and what differs on a phone (`sets.phone`,
ADR-0053). web-core `settings/` holds the rules: `deviceKind` (a screen under 600 CSS px on its shorter side with a finger as
the main pointer is a phone), `effectiveValues` and `valuesIn` (which values hold), `patchToSend` and `withChange` (what a change sends, and what
shows until the core answers). A change names only the entries of the maps (shortcuts, viewers) it is about; the maps the core
takes are made from its latest answer. An answer that a newer revision overtook is dropped (`newestAnswer`). The app reads settings only through `useSettings` and changes them only through
`useSaveSettings`, which writes to the set of this kind of device unless the caller names one. Every call tells the core the
kind of device (header `x-fdash-device`, in the desktop app `device` of the call), only on a phone.

A browser keeps in `localStorage`: a copy of the settings as the core answered them last (`fdash.settings`, port
`SettingsCopyStore`), which stands in the query cache from the first render on and is asked for anew at once; and the state of
its windows (`fdash.deviceSettings`, `DeviceState`: the splitter and the last choice of the drop menu). Up to version 9 that
second entry had settings too: `useOldDeviceSettings` sends those that differ from the default and have no value on the server
yet, then stores the state alone as version 10 and a mark that it is done (`fdash.settingsTakenOver`), which a tab with an older fdash
does not touch. After a `CONFLICT` it asks again what is left to take over. That code goes before 1.0.
