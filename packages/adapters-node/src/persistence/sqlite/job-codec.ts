import { PathSegmentSchema, VfsPathSchema } from "@fdash/contracts";
import {
  createPlan,
  type DomainError,
  type DomainErrorCode,
  domainError,
  err,
  isDomainErrorCode,
  type JobProgress,
  type JobResult,
  type JobTask,
  type Operation,
  ok,
  type Plan,
  type PlanId,
  type Result,
} from "@fdash/domain";
import { z } from "zod";
import { defineVersionedFormat, type VersionedFormat } from "../../storage/versioned-format.ts";
import { fromPathDto, toPathDto } from "../../wire/path-dto.ts";
import { operationFromDto, operationToDto } from "../../wire/plan-dto.ts";

/*
 * The JSON columns of the `jobs` table (brief 10.3, ADR-0018). Each is a versioned format of its
 * own; paths are stored structured, names as segments, so names that are not UTF-8 never become
 * lone surrogates in JSON or SQLite (G15). These shapes belong to this adapter, not to the wire.
 */

/** Conflict policies as stored (also by `draft-codec.ts`). */
export const ConflictPolicy = z.enum(["ask", "overwrite", "skip", "rename", "overwriteIfNewer"]);

const StoredOperationSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("mkdir"), path: VfsPathSchema }),
  z.object({ type: z.literal("copy"), from: VfsPathSchema, to: VfsPathSchema }),
  z.object({ type: z.literal("move"), from: VfsPathSchema, to: VfsPathSchema }),
  z.object({ type: z.literal("rename"), path: VfsPathSchema, newName: PathSegmentSchema }),
  z.object({ type: z.literal("delete"), path: VfsPathSchema }),
  z.object({ type: z.literal("writeFile"), path: VfsPathSchema, contentBase64: z.string() }),
  z.object({
    type: z.literal("pluginOperation"),
    pluginId: z.string(),
    operationId: z.string(),
    input: z.json(),
    inputs: z.array(VfsPathSchema),
    declaredOutputs: z.array(VfsPathSchema),
  }),
]);

const StoredPlanSchema = z.object({
  id: z.string().min(1),
  title: z.string(),
  origin: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("core") }),
    z.object({ kind: z.literal("plugin"), pluginId: z.string() }),
  ]),
  operations: z.array(StoredOperationSchema),
  conflictPolicy: ConflictPolicy,
});

const StoredProgressSchema = z.object({
  phase: z.enum(["scanning", "working"]),
  bytesDone: z.number().nonnegative(),
  bytesTotal: z.number().nonnegative().optional(),
  itemsDone: z.int().nonnegative(),
  itemsTotal: z.int().nonnegative().optional(),
  currentItem: VfsPathSchema.optional(),
});

const StoredErrorSchema = z.object({
  code: z.string(),
  message: z.string(),
  details: z.record(z.string(), z.json()).optional(),
});

const StoredTaskSchema = z.object({
  pluginId: z.string(),
  taskName: z.string(),
  input: z.json(),
  /** Version 2 (OQ-5); `""` for tasks stored before, so they restart with the installed version. */
  pluginVersion: z.string(),
});
const StoredResultSchema = z.object({
  planId: z.string().optional(),
  itemsSkipped: z.int().nonnegative().optional(),
  warnings: z.array(z.string()).optional(),
  /** Version 2: the summary of a plugin task's report (the rows are in `job_reports`). */
  report: z.object({ title: z.string().optional(), rows: z.int().nonnegative() }).optional(),
});

const StoredReportSchema = z.object({
  title: z.string().optional(),
  columns: z.array(
    z.object({ id: z.string(), title: z.string(), kind: z.enum(["text", "number", "date", "badge"]) }),
  ),
  rows: z.array(z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]))),
});

/** The `report_json` column of `job_reports`. */
export const REPORT_FORMAT = defineVersionedFormat({
  name: "job-report",
  schema: StoredReportSchema,
  currentVersion: 1,
  migrations: {},
});

export const PLAN_FORMAT = defineVersionedFormat({
  name: "job-plan",
  schema: StoredPlanSchema,
  currentVersion: 1,
  migrations: {},
});
export const PROGRESS_FORMAT = defineVersionedFormat({
  name: "job-progress",
  schema: StoredProgressSchema,
  currentVersion: 1,
  migrations: {},
});
export const ERROR_FORMAT = defineVersionedFormat({
  name: "job-error",
  schema: StoredErrorSchema,
  currentVersion: 1,
  migrations: {},
});
export const TASK_FORMAT = defineVersionedFormat({
  name: "job-task",
  schema: StoredTaskSchema,
  currentVersion: 2,
  migrations: {
    // 1 -> 2: the plugin version a task was started with is unknown for older tasks.
    1: (document) => ({ ...document, pluginVersion: "" }),
  },
});
export const RESULT_FORMAT = defineVersionedFormat({
  name: "job-result",
  schema: StoredResultSchema,
  currentVersion: 2,
  migrations: {
    // 1 -> 2: `report` is new and optional; older results have none.
    1: (document) => document,
  },
});

/** Encodes a value of a format as JSON text for its column. */
export function encodeColumn<T>(format: VersionedFormat<T>, value: T): string {
  return JSON.stringify(format.encode(value));
}

/** Decodes a column; JSON syntax errors and format errors both become a message naming the format. */
export function decodeColumn<T>(format: VersionedFormat<T>, text: string): Result<T, string> {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return err(`${format.name}: the stored JSON is unreadable`);
  }
  const decoded = format.decode(raw);
  return decoded.ok ? ok(decoded.value) : err(decoded.error.message);
}

// ---- domain <-> stored ------------------------------------------------------------------------

type StoredPlan = z.output<typeof StoredPlanSchema>;

export function planToStored(plan: Plan): StoredPlan {
  return {
    id: plan.id,
    title: plan.title,
    origin: plan.origin,
    operations: plan.operations.map(operationToStored),
    conflictPolicy: plan.conflictPolicy,
  };
}

type StoredOperation = z.output<typeof StoredOperationSchema>;

/** The stored form keeps `writeFile` content, which the wire form leaves out (P-13). */
function operationToStored(operation: Operation): StoredOperation {
  return operation.type === "writeFile"
    ? {
        type: "writeFile",
        path: toPathDto(operation.path),
        contentBase64: Buffer.from(operation.content).toString("base64"),
      }
    : (operationToDto(operation) as Exclude<StoredOperation, { type: "writeFile" }>);
}

function operationFromStored(stored: StoredOperation): Result<Operation, DomainError> {
  if (stored.type !== "writeFile") return operationFromDto(stored);
  const at = fromPathDto(stored.path);
  return at.ok
    ? ok({
        type: "writeFile",
        path: at.value,
        content: new Uint8Array(Buffer.from(stored.contentBase64, "base64")),
      })
    : at;
}

export function planFromStored(stored: StoredPlan): Result<Plan, string> {
  const operations: Operation[] = [];
  for (const operation of stored.operations) {
    const decoded = operationFromStored(operation);
    if (!decoded.ok) return err(`job-plan: ${decoded.error.message}`);
    operations.push(decoded.value);
  }
  return ok(
    createPlan({
      id: stored.id as PlanId,
      title: stored.title,
      origin: stored.origin,
      operations,
      conflictPolicy: stored.conflictPolicy,
    }),
  );
}

export function progressToStored(progress: JobProgress): z.output<typeof StoredProgressSchema> {
  // `waiting` is live only (R-B1): a stored job is never waiting for this run's cleanup.
  const { currentItem, waiting: _live, ...rest } = progress;
  return currentItem === undefined ? rest : { ...rest, currentItem: toPathDto(currentItem) };
}

export function progressFromStored(
  stored: z.output<typeof StoredProgressSchema>,
): Result<JobProgress, string> {
  const progress: JobProgress = {
    phase: stored.phase,
    bytesDone: stored.bytesDone,
    itemsDone: stored.itemsDone,
    ...(stored.bytesTotal === undefined ? {} : { bytesTotal: stored.bytesTotal }),
    ...(stored.itemsTotal === undefined ? {} : { itemsTotal: stored.itemsTotal }),
  };
  if (stored.currentItem === undefined) return ok(progress);
  const item = fromPathDto(stored.currentItem);
  // The current item is informational: an unreadable one is dropped, not an error.
  return ok(item.ok ? { ...progress, currentItem: item.value } : progress);
}

export function errorToStored(error: DomainError): z.output<typeof StoredErrorSchema> {
  return error.details === undefined
    ? { code: error.code, message: error.message }
    : {
        code: error.code,
        message: error.message,
        details: JSON.parse(JSON.stringify(error.details)) as Record<string, z.core.util.JSONType>,
      };
}

export function errorFromStored(stored: z.output<typeof StoredErrorSchema>): DomainError {
  const code: DomainErrorCode = isDomainErrorCode(stored.code) ? stored.code : "IO_ERROR";
  return domainError(code, stored.message, stored.details);
}

export function taskToStored(task: JobTask): z.output<typeof StoredTaskSchema> {
  return {
    pluginId: task.pluginId,
    taskName: task.taskName,
    input: task.input as z.core.util.JSONType,
    pluginVersion: task.pluginVersion,
  };
}

export function taskFromStored(stored: z.output<typeof StoredTaskSchema>): JobTask {
  return stored;
}

export function resultToStored(result: JobResult): z.output<typeof StoredResultSchema> {
  return {
    ...(result.planId === undefined ? {} : { planId: result.planId }),
    ...(result.itemsSkipped === undefined ? {} : { itemsSkipped: result.itemsSkipped }),
    ...(result.warnings === undefined ? {} : { warnings: [...result.warnings] }),
    ...(result.report === undefined ? {} : { report: { ...result.report } }),
  };
}

export function resultFromStored(stored: z.output<typeof StoredResultSchema>): JobResult {
  return {
    ...(stored.planId === undefined ? {} : { planId: stored.planId as PlanId }),
    ...(stored.itemsSkipped === undefined ? {} : { itemsSkipped: stored.itemsSkipped }),
    ...(stored.warnings === undefined ? {} : { warnings: stored.warnings }),
    ...(stored.report === undefined ? {} : { report: reportSummary(stored.report) }),
  };
}

function reportSummary(report: { readonly title?: string | undefined; readonly rows: number }) {
  return report.title === undefined ? { rows: report.rows } : { title: report.title, rows: report.rows };
}
