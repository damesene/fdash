import { z } from "zod";
import {
  ConflictPolicySchema,
  ConflictResolutionSchema,
  ErrorBodySchema,
  FileTimeSchema,
  IdSchema,
  PathSegmentSchema,
  TimestampSchema,
  VfsPathSchema,
} from "./common.ts";
import { JobLabelSchema } from "./job-label.ts";
import { MAX_PLAN_SOURCES, PlanSchema } from "./plans.ts";
import { PLUGIN_ID_PATTERN } from "./plugins/manifest-contributions.ts";

/** Most rows of a plugin report (brief 8.6); a task returning more fails with a clear message. */
export const MAX_REPORT_ROWS = 10_000;

export const JobStatusSchema = z.enum([
  "draft",
  "queued",
  "running",
  "waitingInput",
  "cancelling",
  "succeeded",
  "failed",
  "cancelled",
  "interrupted",
]);

export const JobProgressSchema = z.object({
  phase: z.enum(["scanning", "working"]),
  /** The job waits for the startup cleanup before its worker starts (an optional field, not a phase, G34). */
  waiting: z.literal(true).optional(),
  bytesDone: z.number().nonnegative(),
  bytesTotal: z.number().nonnegative().optional(),
  itemsDone: z.int().nonnegative(),
  itemsTotal: z.int().nonnegative().optional(),
  currentItem: VfsPathSchema.optional(),
});

/** A conflict while copying or moving: which item exists and what both sides look like. */
export const ConflictQuestionSchema = z.object({
  questionId: z.string().min(1),
  kind: z.literal("conflict"),
  source: VfsPathSchema,
  target: VfsPathSchema,
  sourceSize: z.number().nonnegative().optional(),
  targetSize: z.number().nonnegative().optional(),
  sourceMtimeMs: FileTimeSchema.optional(),
  targetMtimeMs: FileTimeSchema.optional(),
});

/** A question a plugin task asks (`job.ask`, M5): one of the offered choices. */
export const ChoiceQuestionSchema = z.object({
  questionId: z.string().min(1),
  kind: z.literal("choice"),
  title: z.string().max(200),
  message: z.string().max(4_000),
  choices: z
    .array(z.object({ id: z.string().min(1).max(64), label: z.string().min(1).max(200) }))
    .min(1)
    .max(10),
  defaultChoice: z.string().optional(),
});

/**
 * A copy or move would write a name the target root cannot store (G45), found in the scan phase
 * before any byte is written. `target` is the path as it would be; `suggestedName` a name the root
 * accepts. Answered like a conflict, with `skip` or `rename` (to `suggestedName`); the user cancels
 * the job to stop it.
 */
export const InvalidNameQuestionSchema = z.object({
  questionId: z.string().min(1),
  kind: z.literal("invalidName"),
  source: VfsPathSchema,
  target: VfsPathSchema,
  problem: z.enum(["notUtf8", "reservedCharacter", "reservedName", "trailingDotOrSpace", "tooLong"]),
  suggestedName: PathSegmentSchema,
});

export const JobQuestionSchema = z.discriminatedUnion("kind", [
  ConflictQuestionSchema,
  ChoiceQuestionSchema,
  InvalidNameQuestionSchema,
]);

/** The answer to a conflict question, and to an `invalidName` question (`skip` or `rename`). */
export const ConflictAnswerSchema = z.object({
  questionId: z.string().min(1),
  resolution: ConflictResolutionSchema,
  applyToAll: z.boolean(),
});

/** The answer to a choice question: the id of the chosen choice. */
export const ChoiceAnswerSchema = z.object({
  questionId: z.string().min(1),
  choice: z.string().min(1).max(64),
});

export const JobAnswerSchema = z.union([ConflictAnswerSchema, ChoiceAnswerSchema]);

/**
 * A report a plugin task produced (brief 8.5, 8.6): a table the core renders. `rows` are objects
 * keyed by column id; values are text, numbers or null. Fetched with `GET /jobs/:id/report`.
 */
export const ReportColumnSchema = z.object({
  id: z.string().min(1).max(64),
  title: z.string().max(200),
  kind: z.enum(["text", "number", "date", "badge"]),
});

export const ReportCellSchema = z.union([z.string(), z.number(), z.boolean(), z.null()]);

export const JobReportSchema = z.object({
  title: z.string().max(200).optional(),
  columns: z.array(ReportColumnSchema).min(1).max(32),
  rows: z.array(z.record(z.string(), ReportCellSchema)).max(MAX_REPORT_ROWS),
});

export const JobResultSchema = z.object({
  planId: IdSchema.optional(),
  /** A plugin task produced a report; its rows come from `GET /jobs/:id/report`. */
  report: z.object({ title: z.string().optional(), rows: z.int().nonnegative() }).optional(),
  itemsSkipped: z.int().nonnegative().optional(),
  warnings: z.array(z.string()).optional(),
});

/** A clipboard draft (brief 11.5): Copy or Cut stored, pasted into a folder later. */
const TransferDraftSchema = z.object({
  kind: z.literal("transfer"),
  mode: z.enum(["copy", "cut"]),
  sources: z.array(VfsPathSchema),
});

/**
 * A plugin's plan template (ADR-0027): Start runs `pluginId`'s operations as a plan into the
 * folder shown then; each output is a list of names below that folder. The operations' `input`
 * stays on the server.
 */
const PlanTemplateDraftSchema = z.object({
  kind: z.literal("planTemplate"),
  pluginId: z.string().min(1),
  pluginVersion: z.string(),
  operations: z.array(
    z.object({
      operationId: z.string().min(1),
      inputs: z.array(VfsPathSchema),
      declaredOutputs: z.array(z.array(PathSegmentSchema)),
    }),
  ),
  conflictPolicy: ConflictPolicySchema,
});

/** What a job waiting for Start (status `draft`) holds; `kind` since API 1.2 (`job.updated` v2). */
export const JobDraftSchema = z.discriminatedUnion("kind", [TransferDraftSchema, PlanTemplateDraftSchema]);

export const JobSchema = z.object({
  id: IdSchema,
  /**
   * `upload` since API 2.2 (`job.updated` v4): files the browser streams, written by the server
   * (ADR-0029). `download` since API 4.3 (`job.updated` v5): a plugin's operation packs the
   * selection into one file streamed to the browser (ADR-0033).
   */
  kind: z.enum(["plan", "pluginTask", "upload", "download"]),
  status: JobStatusSchema,
  /** What the job does, as data clients render (API 2.0; a text before). */
  label: JobLabelSchema,
  plan: PlanSchema.optional(),
  draft: JobDraftSchema.optional(),
  /**
   * The plugin task a `pluginTask` job runs (F-21); its input stays on the server. `quiet` (API 6.1, ADR-0045):
   * a plugin's page started it, so it is no part of the history once it ended well with nothing to look at.
   */
  task: z
    .object({
      pluginId: z.string().min(1),
      taskName: z.string().min(1),
      pluginVersion: z.string(),
      quiet: z.literal(true).optional(),
    })
    .optional(),
  progress: JobProgressSchema,
  result: JobResultSchema.optional(),
  error: ErrorBodySchema.optional(),
  /** The pending question while the job is `waitingInput`. */
  question: JobQuestionSchema.optional(),
  /** Set on a `queued` job held because a restart is scheduled ("Waiting for application restart"). */
  holdReason: z.literal("restart").optional(),
  createdAt: TimestampSchema,
  startedAt: TimestampSchema.optional(),
  finishedAt: TimestampSchema.optional(),
  attempt: z.int().positive(),
  /** An interrupted job that cannot be resumed, only discarded, and why (ADR-0018, G37). */
  notResumable: z.object({ reason: z.string() }).optional(),
  /** A failed job the user retried: the id of the new job that runs its plan again (API 1.1). */
  retriedAs: IdSchema.optional(),
});

export const SubmitJobRequestSchema = z.object({
  planId: IdSchema,
  /** Indexes of operations the user deselected in the preview. */
  excludedOperations: z.array(z.int().nonnegative()).max(MAX_PLAN_SOURCES).optional(),
  /**
   * Indexes of edits that may separate a file from its other names (API 6.3.0, ADR-0049). An edit of a
   * file with several hard links that is not named here leaves the file as it is.
   */
  separateHardLinks: z.array(z.int().nonnegative()).max(MAX_PLAN_SOURCES).optional(),
});

export const CreateDraftRequestSchema = z.object({
  kind: z.enum(["copy", "cut"]),
  sources: z.array(VfsPathSchema).min(1).max(MAX_PLAN_SOURCES),
});

export const AddToDraftRequestSchema = z.object({
  sources: z.array(VfsPathSchema).min(1).max(MAX_PLAN_SOURCES),
});

export const PasteDraftRequestSchema = z.object({
  targetDir: VfsPathSchema,
  conflictPolicy: ConflictPolicySchema,
});

/**
 * `POST /jobs/drafts/:id/start` (ADR-0027): Start on any job waiting for it, into `targetDir`.
 * `conflictPolicy` applies to a clipboard draft (`ask` when absent); a plan template uses its own.
 */
export const StartDraftRequestSchema = z.object({
  targetDir: VfsPathSchema,
  conflictPolicy: ConflictPolicySchema.optional(),
});

/** A file of an upload: its path below the target folder (its name last) and its size in bytes. */
export const UploadFileSchema = z.object({
  path: z.array(PathSegmentSchema).min(1),
  size: z.int().nonnegative(),
});

/**
 * `POST /jobs/upload` (API 2.2, ADR-0029): one upload job for the files and folders of one user
 * action into `targetDir`. `folders` are paths below it created first (empty ones too); the files
 * then come one by one, in this order, with `PUT /jobs/:id/files/:index`. `ask` refuses existing
 * file names and answers them instead of a job.
 */
export const CreateUploadRequestSchema = z.object({
  targetDir: VfsPathSchema,
  files: z.array(UploadFileSchema).max(MAX_PLAN_SOURCES),
  folders: z.array(z.array(PathSegmentSchema).min(1)).max(MAX_PLAN_SOURCES),
  conflictPolicy: z.enum(["ask", "overwrite", "rename"]),
});

/**
 * The answer to `POST /jobs/upload`: the started job, or (policy `ask`) the indexes in `files` of
 * the files whose names exist, nothing created.
 */
export const CreateUploadResponseSchema = z.discriminatedUnion("outcome", [
  z.object({ outcome: z.literal("started"), job: JobSchema }),
  z.object({ outcome: z.literal("exists"), files: z.array(z.int().nonnegative()) }),
]);

/** `PUT /jobs/:id/files/:index`: the upload job after the file (API 2.2). */
export const UploadFileResponseSchema = z.object({ job: JobSchema });

/**
 * `POST /jobs/download` (API 4.3, ADR-0033): one download job that packs `sources` (items of one
 * folder) with the plugin operation `operationId` of `pluginId`, which must declare the `download`
 * role. The browser then fetches `GET /jobs/:id/download`, which starts the job and streams it.
 */
export const CreateDownloadRequestSchema = z.object({
  sources: z.array(VfsPathSchema).min(1).max(MAX_PLAN_SOURCES),
  pluginId: z.string().regex(PLUGIN_ID_PATTERN),
  operationId: z.string().min(1).max(64),
});

/** `POST /jobs/clear-finished` (API 1.3): how many done and cancelled jobs it removed. */
export const ClearFinishedJobsResponseSchema = z.object({ removed: z.int().nonnegative() });

export type JobDto = z.infer<typeof JobSchema>;
export type UploadFileDto = z.infer<typeof UploadFileSchema>;
export type CreateUploadRequestDto = z.infer<typeof CreateUploadRequestSchema>;
export type CreateUploadResponseDto = z.infer<typeof CreateUploadResponseSchema>;
export type CreateDownloadRequestDto = z.infer<typeof CreateDownloadRequestSchema>;
export type JobDraftDto = z.infer<typeof JobDraftSchema>;
export type JobStatusDto = z.infer<typeof JobStatusSchema>;
export type JobProgressDto = z.infer<typeof JobProgressSchema>;
export type JobQuestionDto = z.infer<typeof JobQuestionSchema>;
export type JobAnswerDto = z.infer<typeof JobAnswerSchema>;
export type JobReportDto = z.infer<typeof JobReportSchema>;
