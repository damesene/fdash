import { z } from "zod";
import {
  ConflictResolutionSchema,
  ErrorBodySchema,
  ErrorCodeSchema,
  IdSchema,
  ProviderIdSchema,
  RootIdSchema,
  VfsPathStringSchema,
} from "../common.ts";
import { RootCapabilitiesSchema } from "../entries.ts";
import { JobProgressSchema, JobQuestionSchema, JobResultSchema } from "../jobs.ts";
import { PlanSchema } from "../plans.ts";

/**
 * Messages between the server (supervisor side) and a job worker process over the IPC channel.
 * Both sides validate every message; an invalid message is a protocol error and the worker is killed.
 */
export const WORKER_PROTOCOL_VERSION = 1;

/**
 * How the worker reaches a root's storage. A union on `type` so new providers (SFTP, cloud) are
 * additive; the worker builds the matching `VfsProvider` through a factory in `adapters-node`.
 * Provider details never leave the server side (they are never sent to the browser).
 */
export const WorkerRootProviderSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("local"), osPath: z.string().min(1) }),
  /**
   * A mounted root: the worker opens `source` (a path in another root of the same message) with the
   * provider code of plugin `pluginId` from `plugins`. Nested mounts chain through `source`.
   */
  z.object({
    type: z.literal("plugin"),
    providerId: ProviderIdSchema,
    pluginId: z.string().min(1),
    source: VfsPathStringSchema,
  }),
]);

/**
 * Plugin code a plan worker loads (mounted roots, `pluginOperation` steps). The worker runs it with
 * read access to `directory` and, for providers, to the outermost source file only; it reaches
 * every other path through the core's VFS (brief 8.1, ADR-0003).
 */
export const WorkerPluginCodeSchema = z.object({
  id: z.string().min(1),
  version: z.string().min(1),
  /** OS path of the plugin's directory (server side only, like `osPath`). */
  directory: z.string().min(1),
  /** Server entry module, relative to `directory`. */
  serverEntry: z.string().min(1),
});

/** A root as a plan worker needs it. */
export const WorkerRootSchema = z.object({
  id: RootIdSchema,
  capabilities: RootCapabilitiesSchema,
  provider: WorkerRootProviderSchema,
});

/**
 * The job a worker runs.
 * - `plan`: executes a validated plan; receives the roots it touches and the steps completed in
 *   earlier attempts.
 * - `pluginTask`: runs plugin code. It receives no roots and no provider details: plugin code must
 *   not learn OS locations or credentials, and reads files only through the supervisor (read-only
 *   request messages, defined with the plugin task runtime in M5, ADR-0010).
 */
export const WorkerJobSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("plan"),
    id: IdSchema,
    attempt: z.int().positive(),
    plan: PlanSchema,
    roots: z.array(WorkerRootSchema).min(1),
    /** Code of the plugins whose providers or operations the plan uses. */
    plugins: z.array(WorkerPluginCodeSchema).default([]),
    /** Refs of steps completed in earlier attempts. */
    completedSteps: z.array(z.string()),
    verifyCrossDeviceMoveWithChecksum: z.boolean(),
  }),
  // Strict: a stray `roots` field is a protocol error, never silently dropped.
  z.strictObject({
    kind: z.literal("pluginTask"),
    id: IdSchema,
    attempt: z.int().positive(),
    task: z.object({ pluginId: z.string().min(1), taskName: z.string().min(1), input: z.unknown() }),
  }),
]);

export const SupervisorToWorkerSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("start"),
    protocolVersion: z.literal(WORKER_PROTOCOL_VERSION),
    job: WorkerJobSchema,
    heartbeatIntervalMs: z.int().positive(),
  }),
  z.object({ type: z.literal("cancel"), reason: z.string() }),
  z.object({
    type: z.literal("answer"),
    questionId: z.string().min(1),
    resolution: ConflictResolutionSchema,
    applyToAll: z.boolean(),
  }),
]);

export const WorkerStepSchema = z.object({
  seq: z.int().nonnegative(),
  operationIndex: z.int().nonnegative(),
  ref: z.string().min(1),
  source: VfsPathStringSchema.optional(),
  target: VfsPathStringSchema.optional(),
  status: z.enum(["done", "skipped", "failed"]),
  bytes: z.number().nonnegative(),
  errorCode: ErrorCodeSchema.optional(),
});

export const WorkerToSupervisorSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("ready"), protocolVersion: z.literal(WORKER_PROTOCOL_VERSION) }),
  z.object({ type: z.literal("heartbeat"), ts: z.int().nonnegative() }),
  /** At most four per second. */
  z.object({ type: z.literal("progress"), progress: JobProgressSchema }),
  z.object({
    type: z.literal("stepStarted"),
    ref: z.string().min(1),
    current: VfsPathStringSchema.optional(),
    /**
     * Temporary file this step writes, to delete if the worker is killed during the step. A VfsPath,
     * never an OS path. The supervisor deletes it through the root's provider only if its name is
     * `.fdash-partial-<jobId>-<seq>` for this job (`isPartialFileFor` in the domain); anything else is
     * a protocol error, so a worker cannot make the server delete an arbitrary file.
     */
    partial: VfsPathStringSchema.optional(),
  }),
  /**
   * A further temporary file of the running step: one per output a `pluginOperation` writes
   * (`.fdash-partial-<jobId>-<seq>-<part>`). Same deletion rule as `stepStarted.partial`; it must lie
   * below one of the step's declared outputs.
   */
  z.object({ type: z.literal("partialFile"), ref: z.string().min(1), path: VfsPathStringSchema }),
  z.object({ type: z.literal("stepsDone"), steps: z.array(WorkerStepSchema).min(1) }),
  z.object({ type: z.literal("question"), question: JobQuestionSchema }),
  z.object({
    type: z.literal("log"),
    level: z.enum(["debug", "info", "warn", "error"]),
    message: z.string(),
    fields: z.record(z.string(), z.unknown()).optional(),
  }),
  z.object({
    type: z.literal("result"),
    status: z.enum(["succeeded", "failed", "cancelled"]),
    result: JobResultSchema.optional(),
    error: ErrorBodySchema.optional(),
  }),
]);

export type WorkerRoot = z.infer<typeof WorkerRootSchema>;
export type WorkerPluginCode = z.infer<typeof WorkerPluginCodeSchema>;
export type WorkerJob = z.infer<typeof WorkerJobSchema>;
export type SupervisorToWorker = z.infer<typeof SupervisorToWorkerSchema>;
export type WorkerToSupervisor = z.infer<typeof WorkerToSupervisorSchema>;
export type WorkerStep = z.infer<typeof WorkerStepSchema>;
