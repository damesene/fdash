import { z } from "zod";
import {
  ConflictResolutionSchema,
  ErrorBodySchema,
  ErrorCodeSchema,
  IdSchema,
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

/** A root as the worker needs it: including the OS location, which never leaves the server side. */
export const WorkerRootSchema = z.object({
  id: RootIdSchema,
  osPath: z.string().min(1),
  capabilities: RootCapabilitiesSchema,
});

export const WorkerJobSchema = z.object({
  id: IdSchema,
  kind: z.enum(["plan", "pluginTask"]),
  attempt: z.int().positive(),
  plan: PlanSchema.optional(),
  task: z.object({ pluginId: z.string(), taskName: z.string(), input: z.unknown() }).optional(),
});

export const SupervisorToWorkerSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("start"),
    protocolVersion: z.literal(WORKER_PROTOCOL_VERSION),
    job: WorkerJobSchema,
    roots: z.array(WorkerRootSchema),
    /** Refs of steps completed in earlier attempts. */
    completedSteps: z.array(z.string()),
    heartbeatIntervalMs: z.int().positive(),
    verifyCrossDeviceMoveWithChecksum: z.boolean(),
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
    /** OS location of a temporary file to delete if the worker is killed during this step. */
    tempPath: z.string().optional(),
  }),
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
export type WorkerJob = z.infer<typeof WorkerJobSchema>;
export type SupervisorToWorker = z.infer<typeof SupervisorToWorkerSchema>;
export type WorkerToSupervisor = z.infer<typeof WorkerToSupervisorSchema>;
export type WorkerStep = z.infer<typeof WorkerStepSchema>;
