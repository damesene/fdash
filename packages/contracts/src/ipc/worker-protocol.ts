import { z } from "zod";
import {
  ConflictResolutionSchema,
  ErrorBodySchema,
  ErrorCodeSchema,
  IdSchema,
  RootIdSchema,
  VfsPathSchema,
} from "../common.ts";
import { RootCapabilitiesSchema } from "../entries.ts";
import { JobProgressSchema, JobQuestionSchema, JobResultSchema } from "../jobs.ts";
import { PlanSchema } from "../plans.ts";

/**
 * Messages between the server (supervisor side) and a job worker process over the IPC channel.
 * Both sides validate every message; an invalid message is a protocol error and the worker is killed.
 */
export const WORKER_PROTOCOL_VERSION = 2;

/**
 * The `protocolVersion` a peer announces in its first message (`ready` from the worker, `start`
 * from the supervisor), read before full validation (G19), so a peer of another version is told so
 * instead of getting a generic protocol error. `undefined` for any other message.
 */
export function announcedWorkerProtocolVersion(raw: unknown, type: "ready" | "start"): unknown {
  if (typeof raw !== "object" || raw === null) return undefined;
  const message = raw as { readonly type?: unknown; readonly protocolVersion?: unknown };
  return message.type === type ? message.protocolVersion : undefined;
}

/**
 * The details of an `incompatibleWorkerProtocol` failure (G19), the same shape whichever side
 * notices it (R-B5): each side's protocol version as JSON text, so a version of any type the peer
 * announced is kept as it was sent.
 */
export function incompatibleWorkerProtocolDetails(versions: {
  readonly worker: unknown;
  readonly server: unknown;
}): {
  readonly reason: "incompatibleWorkerProtocol";
  readonly workerVersion: string;
  readonly serverVersion: string;
} {
  return {
    reason: "incompatibleWorkerProtocol",
    workerVersion: versionText(versions.worker),
    serverVersion: versionText(versions.server),
  };
}

function versionText(version: unknown): string {
  return JSON.stringify(version) ?? String(version);
}

/**
 * Refs of completed steps per message on resume (F-07): a job resumed after millions of copied
 * files gets them page by page, each asked for by the worker, never as one huge message.
 */
export const COMPLETED_STEPS_PAGE_SIZE = 1000;

/**
 * How the worker reaches a root's storage. A union on `type` so new providers (SFTP, cloud) are
 * additive; the worker builds the matching `VfsProvider` through a factory in `adapters-node`.
 * Provider details never leave the server side (they are never sent to the browser).
 */
export const WorkerRootProviderSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("local"), osPath: z.string().min(1) }),
]);

/**
 * Plugin code a plan needs (paths inside mounts, `pluginOperation` steps). The worker never loads
 * it itself: it starts a plugin sandbox process (ADR-0013) with read access to `directory` only, no
 * write access, no OS paths and no network, and serves it the source and input bytes and accepts
 * its output streams through the core's VFS. Mounts need no entry of their own: a path inside a
 * mount names its source and provider (`VfsPath.mount`), and the provider's plugin is the part of
 * `providerId` before the dot.
 */
export const WorkerPluginCodeSchema = z.object({
  id: z.string().min(1),
  version: z.string().min(1),
  /** OS path of the plugin's directory (server side only, like `osPath`). */
  directory: z.string().min(1),
  /** Server entry module, relative to `directory`. */
  serverEntry: z.string().min(1),
});

/** A configured root as a plan worker needs it. Mounts are derived from the plan's paths. */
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
    plugins: z.array(WorkerPluginCodeSchema),
    /** First page of the refs of steps completed in earlier attempts. */
    completedSteps: z.array(z.string()).max(COMPLETED_STEPS_PAGE_SIZE),
    /**
     * More pages follow (F-07). The worker asks for each with `nextCompletedSteps` and starts
     * executing only after the last page (`more: false`). Absent means no more pages.
     */
    moreCompletedSteps: z.boolean().optional(),
    verifyCrossDeviceMoveWithChecksum: z.boolean(),
  }),
  /**
   * Removes the partial files of jobs interrupted by a server restart (brief 7.4), in a worker so
   * the server does no bulk file I/O and starts listening at once (principle 3, P-8). `places` are
   * directories next to a target (`deep: false`) and copied or moved trees (`deep: true`); only
   * `.fdash-partial-<jobId>-*` files of each listed job are removed, links are never followed.
   */
  z.strictObject({
    kind: z.literal("cleanup"),
    id: IdSchema,
    attempt: z.int().positive(),
    roots: z.array(WorkerRootSchema).min(1),
    jobs: z.array(
      z.object({
        jobId: IdSchema,
        places: z.array(z.object({ dir: VfsPathSchema, deep: z.boolean() })),
      }),
    ),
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
  /** The next page of completed step refs, the answer to `nextCompletedSteps` (F-07). */
  z.object({
    type: z.literal("completedSteps"),
    refs: z.array(z.string()).max(COMPLETED_STEPS_PAGE_SIZE),
    more: z.boolean(),
  }),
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
  source: VfsPathSchema.optional(),
  target: VfsPathSchema.optional(),
  status: z.enum(["done", "skipped", "failed"]),
  bytes: z.number().nonnegative(),
  errorCode: ErrorCodeSchema.optional(),
});

export const WorkerToSupervisorSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("ready"), protocolVersion: z.literal(WORKER_PROTOCOL_VERSION) }),
  z.object({ type: z.literal("heartbeat"), ts: z.int().nonnegative() }),
  /** Asks for the next page of completed step refs, only while `start` or a page said `more`. */
  z.object({ type: z.literal("nextCompletedSteps") }),
  /** At most four per second. */
  z.object({ type: z.literal("progress"), progress: JobProgressSchema }),
  z.object({
    type: z.literal("stepStarted"),
    ref: z.string().min(1),
    current: VfsPathSchema.optional(),
    /**
     * Temporary file this step writes, to delete if the worker is killed during the step. A VfsPath,
     * never an OS path. The supervisor deletes it through the root's provider only if its name is
     * `.fdash-partial-<jobId>-<seq>` for this job (`isPartialFileFor` in the domain); anything else is
     * a protocol error, so a worker cannot make the server delete an arbitrary file.
     */
    partial: VfsPathSchema.optional(),
  }),
  /**
   * A further temporary file of the running step: one per output a `pluginOperation` writes
   * (`.fdash-partial-<jobId>-<seq>-<part>`). Same deletion rule as `stepStarted.partial`; its location
   * must satisfy `isPartialLocationAllowed` for one of the step's declared outputs (next to a file
   * output, anywhere below a directory output; G18).
   */
  z.object({ type: z.literal("partialFile"), ref: z.string().min(1), path: VfsPathSchema }),
  /**
   * One output of a running `pluginOperation` is final: its partial file was renamed into place, so
   * the supervisor stops tracking it (a later kill leaves the finished output alone). For a directory
   * output, `createdDirectories` lists the directories the step created; if the step fails they are
   * removed again when empty, so an aborted unpack leaves no empty folder tree behind.
   */
  z.object({
    type: z.literal("outputDone"),
    ref: z.string().min(1),
    output: VfsPathSchema,
    createdDirectories: z.array(VfsPathSchema).optional(),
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
export type WorkerPluginCode = z.infer<typeof WorkerPluginCodeSchema>;
export type WorkerJob = z.infer<typeof WorkerJobSchema>;
export type SupervisorToWorker = z.infer<typeof SupervisorToWorkerSchema>;
export type WorkerToSupervisor = z.infer<typeof WorkerToSupervisorSchema>;
export type WorkerStep = z.infer<typeof WorkerStepSchema>;
