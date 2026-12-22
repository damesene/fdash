# ADR-0027: Jobs that wait for Start: plugin operations with the target chosen at start

- **Status:** Accepted (owner go-ahead 2026-12-21)
- **Date:** 2026-12-21

## Context

The owner wants "Unpack" to work like Copy (2026-12-21): choosing it creates a job that waits on
the jobs bar, and Start runs it into whatever folder is shown then. Today only clipboard drafts
wait unstarted, and their shape is specific to copy and move end to end:

- **Domain.** `Job.draft` is `{ mode: "copy" | "cut", sources: VfsPath[] }`; `createDraftJob`,
  `addToDraft` and `consumeCutDraft` (`job-factory.ts`) build, extend and consume it; a cut draft
  becomes the queued job of its first paste, a copy draft stays.
- **Application.** `JobDrafts` (`create`, `update`, `consume`, `expire`) checks that a stored draft
  still holds the same sources and hands the queued job to the coordinator. `PasteDraft` builds a
  transfer plan from the draft's sources into `targetDir` with a conflict policy.
- **Contracts.** `JobSchema.draft` is `{ mode, sources }`; `POST /jobs/drafts`,
  `/jobs/drafts/:id/add`, `/jobs/drafts/:id/paste` (`targetDir`, `conflictPolicy`).
- **Storage.** The job row stores the draft as JSON (`draft_json`, SQLite `job-codec.ts`;
  stored formats evolve with migrations, ADR-0018).
- **Web.** `clipboardDrafts` reads drafts from the job list; `job.start` (`start-job.ts`) runs
  `clipboard.paste` on the draft; the jobs bar shows any `status: "draft"` job as a not-started
  chip (`jobsBarItems`).

Unpack is a plugin command (`archive-zip.unpack-here`, `archive-zip.unpack-to-folder`). Its
handler sees the selection and the folder shown (`cwd`) and returns `submit-plan` with one
`pluginOperation` per archive (`operationId: "unpack"`, `inputs: [archive]`, `declaredOutputs`:
`cwd` itself, or `cwd/<archive name without .zip>`). The core validates the plan, the client shows
the preview and submits it. The output path is the plugin's decision and is fixed when the command
runs, so it cannot simply be moved to another folder later: "into a folder named after the
archive" is plugin logic, and a plan's declared outputs are checked against the folder they name.

## Decision

1. **A not-started job is a job draft of a kind.** `Job.draft` becomes a discriminated union:
   `{ kind: "transfer", mode: "copy" | "cut", sources }` (today's clipboard draft) and
   `{ kind: "planTemplate", title, pluginId, pluginVersion, operations, conflictPolicy }`. A plan
   template is a plan whose operations' output paths are relative to the folder chosen at Start:
   each declared output is a `target-path { segments }` (the target folder itself with no
   segments, or `<name>` below it); inputs are absolute and fixed (the archive). Everything else
   about the job (status `draft`, expiry, discard, the jobs bar chip, "Not started") stays as it
   is, so the jobs bar and the jobs list need no change beyond the label.
2. **Plugins create it with a new action.** The guest `action` variant gains
   `create-draft(plan-template)` (WIT `guest.wit`, regenerated with `pnpm gen:plugin-runtime`;
   plugin SDK minor version, a capability per ADR-0020 so an older core refuses it clearly). The
   core validates the template like a plan (operations the plugin declared, inputs readable, at
   most `MAX_PLAN_SOURCES`), stores it as a draft job and answers the command with
   `{ type: "draft", job }`.
3. **Start materialises and runs it.** `POST /jobs/drafts/:id/start` (`targetDir`, idempotent)
   replaces the client-side choice between paste and other kinds: for a `transfer` draft it does
   what `paste` does today (the route stays as an alias); for a `planTemplate` it resolves the
   relative outputs against `targetDir`, checks write access there, validates the resulting plan
   with the same `PlanValidator` as any plugin plan and queues it (`JobDrafts.consume`,
   generalised: a template draft is consumed by its first start, like a cut). No preview: the user
   chose the operation and Start says where. The web's `job.start` calls this route for every
   draft kind, so `start-job.ts` stops special-casing the clipboard.
4. **The zip plugin.** "Unpack" is a new command (`archive-zip.unpack`, placements
   `contextMenu` and `palette` like the other zip commands, when
   `allFiles && targetExtensions in ['.zip'] && !inMount`) that returns `create-draft` with one
   `unpack` per archive into `target/<archive name without .zip>`; its chip reads
   "Unpack backup.zip" and Start unpacks into the folder shown. "Unpack here" and "Unpack to folder"
   stay as they are (they run at once into the folder shown).
5. **Stored shape.** The stored `draft_json` gains `kind`; a migration maps a draft without
   `kind` to `kind: "transfer"`, with a test that decodes the previous version. The
   contract's `JobSchema.draft` becomes the same union (API payload version bump per ADR-0015;
   `clipboardDrafts` keeps reading only `kind: "transfer"`).

## Alternatives considered

- **Re-run the plugin command at Start with the new `cwd`.** Small for the core (store pluginId,
  commandId and the selection), but the plugin's answer at Start may differ from what the chip
  promised (a form, a message, another plan), the selection may be gone, and a command is not an
  operation: the core could not show what will run. Rejected.
- **Store a finished plan and only move it at Start.** Moving absolute outputs from one folder to
  another is guessing the plugin's intent ("here" versus "a folder named after the archive").
  Rejected in favour of relative outputs declared by the plugin.
- **A web-only "pending command" that the client keeps until Start.** No server state, so it would
  not survive a reload or show on another device, unlike clipboard drafts (brief 11.5). Rejected.
- **Make Unpack itself always wait.** Changes a working flow without the owner asking; kept as a
  separate "Unpack" next to "Unpack here" and "Unpack to folder" (owner decision 2026-12-21).

## Consequences

- Touches every layer: domain (`JobDraft` union, factory functions), application (`JobDrafts`,
  a `StartDraft` use case with its access check and deny-all probe, plugin command outcome
  `draft`), contracts (WIT, `JobSchema`, a route, JSON Schema conversion), adapters (stored shape
  migration with a decode test, the plugin host's action mapping), plugin SDK (new action helper,
  minor version), web-core (`start-job.ts` through the new route, `jobsBarItems` labels for
  template drafts, `clipboardDrafts` filtering by kind), the zip plugin and e2e (desktop and
  Android: Unpack to…, go to another folder, Start on the chip, the files appear there).
- It is not small and it changes the plugin contract and a stored shape, so it was designed here
  and not built in the jobs bar change; it waited for the owner's go-ahead (STATUS C-79, now
  confirmed).

## Owner decisions (2026-12-21)

- The command is called just **"Unpack"** (in English); "Unpack here" and "Unpack to folder" stay.
- A template draft **expires like a clipboard draft** (`jobs.draftExpiryHours`).
- Start **does not ask** about conflicts: it uses the template's policy (`skip` for unpack).
- Build it generically: plugins should be able to create jobs in the future, not only the zip
  plugin.

## As built (2026-12-21)

- WIT package `fdash:plugin@0.2.0`: `record target-path`, `record template-operation`,
  `record plan-template`, action case `create-draft(plan-template)`; plugin SDK 0.2.0 with
  `actions.createDraft`. The host implements SDK lines 0.2 and 0.1 (`PLUGIN_SDK_VERSIONS`): a 0.1
  plugin never sends the new case, so it runs unchanged.
- Capability `jobs.drafts` (ADR-0020): offered by the server; `InvokePluginCommand` refuses
  `create-draft` with `PLUGIN_ERROR` from a plugin whose manifest neither requires nor uses it.
- Creating the draft checks that the operations are ones the plugin declares, that the caller may
  read every input and that the inputs exist; Start checks the rest (write access to the target,
  outputs, the plugin still enabled) through the same checks as a submitted plan (`checkedPlan`).
- `POST /jobs/drafts/:id/start` takes an optional `conflictPolicy` for a clipboard draft (`ask`
  when absent); `/paste` stays for Ctrl+V. The job keeps its id when a template starts, like a
  pasted cut draft.
- API 1.2.0; `job.updated` payload version 2 (`WS_PAYLOAD_VERSIONS`), because a job's `draft`
  became a union: a client built before reads it as `unknownVersion` and reloads its state.
- Stored `job-draft` format version 2 with a migration from 1 (`kind: "transfer"`).
- Web: `job.start` and `job.discard` act on any waiting job (`jobs/waiting-jobs.ts`); the jobs
  bar's count reads "waiting to start"; `clipboard.clear` stays for keys and menus.
- Owner decision 2026-12-21 (STATUS C-86, API 2.1.0): one rule for every kind. A copy draft no
  longer stays after a paste: Start, Ctrl+V or a menu's Paste turns any waiting job (copy, cut,
  plan template) into the running job itself, with the same id, and no second job is created;
  another copy is copied again. The web replaces the listed waiting job with the started one at
  once (`rememberJob`), so the chip changes state in place.
