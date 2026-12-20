import { z } from "zod";
import {
  ConflictPolicySchema,
  ConflictResolutionSchema,
  ErrorBodySchema,
  FileTimeSchema,
  IdSchema,
  TimestampSchema,
  VfsPathSchema,
} from "./common.ts";
import { MAX_PLAN_SOURCES, PlanSchema } from "./plans.ts";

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

export const JobQuestionSchema = z.object({
  questionId: z.string().min(1),
  kind: z.literal("conflict"),
  source: VfsPathSchema,
  target: VfsPathSchema,
  sourceSize: z.number().nonnegative().optional(),
  targetSize: z.number().nonnegative().optional(),
  sourceMtimeMs: FileTimeSchema.optional(),
  targetMtimeMs: FileTimeSchema.optional(),
});

export const JobAnswerSchema = z.object({
  questionId: z.string().min(1),
  resolution: ConflictResolutionSchema,
  applyToAll: z.boolean(),
});

export const JobResultSchema = z.object({
  planId: IdSchema.optional(),
  itemsSkipped: z.int().nonnegative().optional(),
  warnings: z.array(z.string()).optional(),
});

export const JobSchema = z.object({
  id: IdSchema,
  kind: z.enum(["plan", "pluginTask"]),
  status: JobStatusSchema,
  label: z.string(),
  plan: PlanSchema.optional(),
  draft: z.object({ mode: z.enum(["copy", "cut"]), sources: z.array(VfsPathSchema) }).optional(),
  /** The plugin task a `pluginTask` job runs (F-21); its input stays on the server. */
  task: z.object({ pluginId: z.string().min(1), taskName: z.string().min(1) }).optional(),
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
});

export const SubmitJobRequestSchema = z.object({
  planId: IdSchema,
  /** Indexes of operations the user deselected in the preview. */
  excludedOperations: z.array(z.int().nonnegative()).max(MAX_PLAN_SOURCES).optional(),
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

export type JobDto = z.infer<typeof JobSchema>;
export type JobStatusDto = z.infer<typeof JobStatusSchema>;
export type JobProgressDto = z.infer<typeof JobProgressSchema>;
export type JobQuestionDto = z.infer<typeof JobQuestionSchema>;
export type JobAnswerDto = z.infer<typeof JobAnswerSchema>;
