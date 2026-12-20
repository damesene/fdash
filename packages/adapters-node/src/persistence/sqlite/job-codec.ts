import { PathSegmentSchema, type VfsPathDto, VfsPathSchema } from "@fdash/contracts";
import {
  createPlan,
  type DomainError,
  type DomainErrorCode,
  domainError,
  err,
  isDomainErrorCode,
  type JobDraft,
  type JobProgress,
  type JobResult,
  type JobTask,
  type Operation,
  ok,
  type Plan,
  type PlanId,
  type Result,
  type VfsPath,
} from "@fdash/domain";
import { z } from "zod";
import { defineVersionedFormat, type VersionedFormat } from "../../storage/versioned-format.ts";
import { fromPathDto, fromSegmentDto, toPathDto, toSegmentDto } from "../../wire/path-dto.ts";

/*
 * The JSON columns of the `jobs` table (brief 10.3, ADR-0018). Each is a versioned format of its
 * own; paths are stored structured, names as segments, so names that are not UTF-8 never become
 * lone surrogates in JSON or SQLite (G15). These shapes belong to this adapter, not to the wire.
 */

const ConflictPolicy = z.enum(["ask", "overwrite", "skip", "rename", "overwriteIfNewer"]);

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

const StoredDraftSchema = z.object({ mode: z.enum(["copy", "cut"]), sources: z.array(VfsPathSchema) });
const StoredTaskSchema = z.object({ pluginId: z.string(), taskName: z.string(), input: z.json() });
const StoredResultSchema = z.object({
  planId: z.string().optional(),
  itemsSkipped: z.int().nonnegative().optional(),
  warnings: z.array(z.string()).optional(),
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
export const DRAFT_FORMAT = defineVersionedFormat({
  name: "job-draft",
  schema: StoredDraftSchema,
  currentVersion: 1,
  migrations: {},
});
export const TASK_FORMAT = defineVersionedFormat({
  name: "job-task",
  schema: StoredTaskSchema,
  currentVersion: 1,
  migrations: {},
});
export const RESULT_FORMAT = defineVersionedFormat({
  name: "job-result",
  schema: StoredResultSchema,
  currentVersion: 1,
  migrations: {},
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
type StoredOperation = z.output<typeof StoredOperationSchema>;

export function planToStored(plan: Plan): StoredPlan {
  return {
    id: plan.id,
    title: plan.title,
    origin: plan.origin,
    operations: plan.operations.map(operationToStored),
    conflictPolicy: plan.conflictPolicy,
  };
}

function operationToStored(operation: Operation): StoredOperation {
  switch (operation.type) {
    case "mkdir":
    case "delete":
      return { type: operation.type, path: toPathDto(operation.path) };
    case "copy":
    case "move":
      return { type: operation.type, from: toPathDto(operation.from), to: toPathDto(operation.to) };
    case "rename":
      return { type: "rename", path: toPathDto(operation.path), newName: toSegmentDto(operation.newName) };
    case "writeFile":
      return {
        type: "writeFile",
        path: toPathDto(operation.path),
        contentBase64: Buffer.from(operation.content).toString("base64"),
      };
    case "pluginOperation":
      return {
        type: "pluginOperation",
        pluginId: operation.pluginId,
        operationId: operation.operationId,
        input: operation.input as z.core.util.JSONType,
        inputs: operation.inputs.map(toPathDto),
        declaredOutputs: operation.declaredOutputs.map(toPathDto),
      };
  }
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

function operationFromStored(stored: StoredOperation): Result<Operation, DomainError> {
  const path = (dto: VfsPathDto) => fromPathDto(dto);
  switch (stored.type) {
    case "mkdir":
    case "delete": {
      const at = path(stored.path);
      return at.ok ? ok({ type: stored.type, path: at.value }) : at;
    }
    case "copy":
    case "move": {
      const from = path(stored.from);
      if (!from.ok) return from;
      const to = path(stored.to);
      return to.ok ? ok({ type: stored.type, from: from.value, to: to.value }) : to;
    }
    case "rename": {
      const at = path(stored.path);
      if (!at.ok) return at;
      const newName = fromSegmentDto(stored.newName);
      return newName.ok ? ok({ type: "rename", path: at.value, newName: newName.value }) : newName;
    }
    case "writeFile": {
      const at = path(stored.path);
      return at.ok
        ? ok({
            type: "writeFile",
            path: at.value,
            content: new Uint8Array(Buffer.from(stored.contentBase64, "base64")),
          })
        : at;
    }
    case "pluginOperation": {
      const inputs = paths(stored.inputs);
      if (!inputs.ok) return inputs;
      const outputs = paths(stored.declaredOutputs);
      if (!outputs.ok) return outputs;
      return ok({
        type: "pluginOperation",
        pluginId: stored.pluginId,
        operationId: stored.operationId,
        input: stored.input,
        inputs: inputs.value,
        declaredOutputs: outputs.value,
      });
    }
  }
}

function paths(dtos: readonly VfsPathDto[]): Result<VfsPath[], DomainError> {
  const decoded: VfsPath[] = [];
  for (const dto of dtos) {
    const path = fromPathDto(dto);
    if (!path.ok) return path;
    decoded.push(path.value);
  }
  return ok(decoded);
}

export function progressToStored(progress: JobProgress): z.output<typeof StoredProgressSchema> {
  const { currentItem, ...rest } = progress;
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

export function draftToStored(draft: JobDraft): z.output<typeof StoredDraftSchema> {
  return { mode: draft.mode, sources: draft.sources.map(toPathDto) };
}

export function draftFromStored(stored: z.output<typeof StoredDraftSchema>): Result<JobDraft, string> {
  const sources = paths(stored.sources);
  return sources.ok
    ? ok({ mode: stored.mode, sources: sources.value })
    : err(`job-draft: ${sources.error.message}`);
}

export function taskToStored(task: JobTask): z.output<typeof StoredTaskSchema> {
  return { pluginId: task.pluginId, taskName: task.taskName, input: task.input as z.core.util.JSONType };
}

export function taskFromStored(stored: z.output<typeof StoredTaskSchema>): JobTask {
  return stored;
}

export function resultToStored(result: JobResult): z.output<typeof StoredResultSchema> {
  return {
    ...(result.planId === undefined ? {} : { planId: result.planId }),
    ...(result.itemsSkipped === undefined ? {} : { itemsSkipped: result.itemsSkipped }),
    ...(result.warnings === undefined ? {} : { warnings: [...result.warnings] }),
  };
}

export function resultFromStored(stored: z.output<typeof StoredResultSchema>): JobResult {
  return {
    ...(stored.planId === undefined ? {} : { planId: stored.planId as PlanId }),
    ...(stored.itemsSkipped === undefined ? {} : { itemsSkipped: stored.itemsSkipped }),
    ...(stored.warnings === undefined ? {} : { warnings: stored.warnings }),
  };
}
