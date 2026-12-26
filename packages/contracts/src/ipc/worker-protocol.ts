import { z } from "zod";
import {
  ConflictResolutionSchema,
  ErrorBodySchema,
  ErrorCodeSchema,
  IdSchema,
  PathSegmentSchema,
  RootIdSchema,
  VfsPathSchema,
} from "../common.ts";
import { RootCapabilitiesSchema } from "../entries.ts";
import {
  KvScopeSchema,
  CallerSchema as RuntimeCallerSchema,
  PlanSchema as RuntimePlanSchema,
  ReportSchema as RuntimeReportSchema,
} from "../generated/plugin-runtime-schemas.ts";
import { JobProgressSchema, JobQuestionSchema, JobResultSchema } from "../jobs.ts";
import { PlanSchema } from "../plans.ts";
import { CompiledPluginSchema } from "../plugins/runtime-envelope.ts";

/**
 * Messages between the server (supervisor side) and a job worker process over their link.
 * Both sides validate every message; an invalid message is a protocol error and the worker is killed.
 */
export const WORKER_PROTOCOL_VERSION = 18;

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
 * Recorded steps per message on resume (F-07): a job resumed after millions of copied
 * files gets them page by page, each asked for by the worker, never as one huge message.
 */
export const RECORDED_STEPS_PAGE_SIZE = 1000;

/** What a step was about to do, recorded before it began (domain `StepIntent`). */
const StepIntentSchema = z.object({
  source: z.object({
    kind: z.enum(["file", "directory", "symlink", "other"]),
    size: z.number().nonnegative().optional(),
    mtimeMs: z.number(),
    identity: z.string().optional(),
    born: z.string().optional(),
    bornUncertain: z.literal(true).optional(),
  }),
  lookalike: z.literal(true).optional(),
  emptied: z.literal(true).optional(),
  copied: z.literal(true).optional(),
  weak: z.literal(true).optional(),
});

/** What earlier attempts recorded about a step (domain `RecordedStep`). */
export const WorkerRecordedStepSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("done"),
    ref: z.string().min(1),
    /** Where the result went, so the worker can see whether it is still there. */
    target: VfsPathSchema.optional(),
    /** Only of a step without a source item (a plugin's output). */
    intent: StepIntentSchema.optional(),
  }),
  z.object({ status: z.literal("skipped"), ref: z.string().min(1) }),
  z.object({
    status: z.literal("started"),
    ref: z.string().min(1),
    target: VfsPathSchema,
    intent: StepIntentSchema,
  }),
]);

/** A step the worker is about to begin (domain `IntendedStep`). */
export const WorkerIntendedStepSchema = z.object({
  operationIndex: z.int().nonnegative(),
  ref: z.string().min(1),
  source: VfsPathSchema,
  target: VfsPathSchema,
  intent: StepIntentSchema,
});

/**
 * Where the content of one `writeFile` operation comes (P-13, protocol 6): the plan names only its
 * size and digest; the supervisor writes the bytes on binary stream `stream` right after `start`.
 */
export const WriteFileStreamSchema = z.object({
  operationIndex: z.int().nonnegative(),
  stream: z.int().nonnegative(),
});

const Sha256Schema = z.string().regex(/^[0-9a-f]{64}$/);

/** Bytes of a file by their digest (domain `FilePart`). */
const WorkerFilePartSchema = z.object({
  offset: z.int().nonnegative(),
  length: z.int().nonnegative(),
  sha256: Sha256Schema,
});

/**
 * How the worker makes the edit that operation `operationIndex` is (a `writeFile` with `edit`, ADR-0049; protocol
 * 18). The new bytes come on the stream of the operation, those of every `new` piece one after the other.
 */
export const WorkerFileEditSchema = z.object({
  operationIndex: z.int().nonnegative(),
  expected: z.object({
    size: z.int().nonnegative(),
    mtimeMs: z.int(),
    parts: z.array(WorkerFilePartSchema),
  }),
  pieces: z.array(
    z.discriminatedUnion("kind", [
      z.object({
        kind: z.literal("old"),
        offset: z.int().nonnegative(),
        length: z.int().nonnegative(),
      }),
      z.object({ kind: z.literal("new"), length: z.int().nonnegative() }),
      z.object({ kind: z.literal("zeros"), length: z.int().nonnegative() }),
      z.object({ kind: z.literal("file"), path: VfsPathSchema, part: WorkerFilePartSchema }),
    ]),
  ),
  /** The user agreed that a file with several names is separated from the others. */
  separateLinks: z.boolean(),
});

/**
 * How the worker reaches a root's storage. A union on `type` so new providers (SFTP, cloud) are
 * additive; the worker builds the matching `VfsProvider` through a factory.
 * Provider details never leave the server side (they are never sent to the browser).
 */
export const WorkerRootProviderSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("local"),
    osPath: z.string().min(1),
    /** The disk that must be there; every call fails while it is another one (ADR-0044). */
    disk: z.int().nonnegative().optional(),
  }),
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
  /**
   * What each of the plugin's operations writes (manifest `output`), by operation id; `download`
   * for the operation a download job runs (its role, ADR-0033).
   */
  operationOutputs: z.record(z.string(), z.enum(["file", "directory", "download"])).optional(),
  /** Full ids of the plugin's VFS providers (`<pluginId>.<id>`). */
  providers: z.array(z.string().min(1)).optional(),
  /** Of a WebAssembly plugin that `WorkerPluginSandbox.wasm` runs (ADR-0042). */
  compiled: CompiledPluginSchema.optional(),
});

/**
 * How a worker starts a plugin sandbox process (ADR-0013): the plugin process entry
 * (`apps/plugin-host`), runtime flags and the folders its own code needs to read. Server side only.
 */
export const WorkerPluginSandboxSchema = z.object({
  entry: z.string().min(1),
  runtimeArgs: z.array(z.string()),
  readPaths: z.array(z.string().min(1)),
  /**
   * What runs plugins with a `.wasm` entry instead (ADR-0042): the executable of the Rust core and their memory
   * limit. Absent: they run as `entry` does. Only the Rust worker knows it.
   */
  wasm: z.object({ executable: z.string().min(1), maxMegabytes: z.int().positive() }).optional(),
});

/** A request of plugin code for stored plugin data, which only the server writes (principle 5). */
export const PluginStoreRequestSchema = z.discriminatedUnion("method", [
  z.object({ method: z.literal("kv.get"), scope: KvScopeSchema, key: z.string() }),
  z.object({ method: z.literal("kv.set"), scope: KvScopeSchema, key: z.string(), value: z.json() }),
  z.object({ method: z.literal("kv.delete"), scope: KvScopeSchema, key: z.string() }),
  z.object({ method: z.literal("kv.list"), scope: KvScopeSchema, prefix: z.string().optional() }),
  z.object({ method: z.literal("settings.get") }),
]);

/** The plan and report a plugin task returned, in the runtime interface's form (ADR-0023). */
export const PluginTaskOutputSchema = z.object({
  plan: RuntimePlanSchema.optional(),
  report: RuntimeReportSchema.optional(),
});

/** What a sandbox announces in `lifecycle.hello` (ADR-0020). */
const WorkerHelloSchema = z.object({
  hostVersion: z.string().min(1),
  apiVersions: z.array(z.string().min(1)).min(1),
  capabilities: z.array(z.string().min(1)),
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
 * - `pluginTask`: runs plugin code in a sandbox process the worker starts (ADR-0013, ADR-0024). The
 *   worker gets the roots the task may read; plugin code never learns OS locations or credentials
 *   and reads files only through the worker, read-only.
 */
export const WorkerJobSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("plan"),
    id: IdSchema,
    attempt: z.int().positive(),
    plan: PlanSchema,
    /** One stream per `writeFile` operation of `plan`, carrying its content (P-13). */
    writeFileStreams: z.array(WriteFileStreamSchema),
    /** One entry per `writeFile` operation with an `edit`. */
    fileEdits: z.array(WorkerFileEditSchema),
    roots: z.array(WorkerRootSchema).min(1),
    /** Code of the plugins whose providers or operations the plan uses. */
    plugins: z.array(WorkerPluginCodeSchema),
    /** How the worker starts their sandboxes (ADR-0013); present when `plugins` is not empty. */
    sandbox: WorkerPluginSandboxSchema.optional(),
    hello: WorkerHelloSchema.optional(),
    /** Whom the plugin calls act for (ADR-0020). */
    caller: RuntimeCallerSchema.optional(),
    /** First page of the steps recorded in earlier attempts. */
    recordedSteps: z.array(WorkerRecordedStepSchema).max(RECORDED_STEPS_PAGE_SIZE),
    /**
     * More pages follow (F-07). The worker asks for each with `nextRecordedSteps` and starts
     * executing only after the last page (`more: false`). Absent means no more pages.
     */
    moreRecordedSteps: z.boolean().optional(),
    verifyCrossDeviceMoveWithChecksum: z.boolean(),
  }),
  /**
   * Removes the partial files of jobs interrupted by a server restart (brief 7.4), in a worker so
   * the server does no bulk file I/O and starts listening at once (principle 3, P-8). `places` are
   * directories next to a target (`deep: false`) and copied or moved trees (`deep: true`); only
   * `.fdash-partial-<jobId>-*` files of each listed job are removed, links are never followed.
   * `files` are such files by their exact paths; their folders are not listed.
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
        files: z.array(VfsPathSchema),
        /** Look at every entry of `places`, however many there are. */
        unbounded: z.literal(true).optional(),
      }),
    ),
  }),
  /**
   * A plugin task (brief 8.1, ADR-0024): the worker starts a plugin sandbox process (ADR-0013) with
   * `sandbox` and `plugin`, says `hello`, runs `tasks.run` and serves the plugin's host imports.
   * `roots` are the roots the task may read (the manifest grants `fs: "read"` and the owner may
   * read them); the worker serves them read-only and the plugin never learns their locations.
   */
  z.strictObject({
    kind: z.literal("pluginTask"),
    id: IdSchema,
    attempt: z.int().positive(),
    task: z.object({ pluginId: z.string().min(1), taskName: z.string().min(1), input: z.json() }),
    plugin: WorkerPluginCodeSchema,
    /** Who the task acts for (ADR-0020); `user`-scoped storage belongs to this user. */
    caller: RuntimeCallerSchema,
    roots: z.array(WorkerRootSchema),
    /** Those of `roots` that a plan could change. The task is told; the worker itself writes to none. */
    writableRoots: z.array(IdSchema),
    /**
     * Hosts the task may reach over `http.fetch` (manifest `permissions.network`, protocol 7): the
     * worker makes the request, the sandbox itself has no network.
     */
    network: z.array(z.string().min(1)),
    sandbox: WorkerPluginSandboxSchema,
    hello: WorkerHelloSchema,
  }),
  /**
   * A download (ADR-0033): the worker runs `operation` (a plugin operation of the `download` role)
   * in a plugin sandbox, with `inputs` as its only readable items, and forwards the one file it
   * writes, named `fileName`, on a binary stream announced with `download`. `plugins` holds the
   * operation's plugin and the providers of mounts the inputs lie in.
   */
  z.strictObject({
    kind: z.literal("download"),
    id: IdSchema,
    attempt: z.int().positive(),
    operation: z.object({
      pluginId: z.string().min(1),
      operationId: z.string().min(1),
      inputs: z.array(VfsPathSchema).min(1),
    }),
    fileName: PathSegmentSchema,
    roots: z.array(WorkerRootSchema).min(1),
    plugins: z.array(WorkerPluginCodeSchema).min(1),
    sandbox: WorkerPluginSandboxSchema,
    hello: WorkerHelloSchema,
    caller: RuntimeCallerSchema,
  }),
]);

export const SupervisorToWorkerSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("start"),
    protocolVersion: z.literal(WORKER_PROTOCOL_VERSION),
    job: WorkerJobSchema,
    heartbeatIntervalMs: z.int().positive(),
    /** Whether the worker may call local filesystems synchronously (`jobs.synchronousFileCalls`). */
    synchronousFileCalls: z.boolean(),
  }),
  z.object({ type: z.literal("cancel"), reason: z.string() }),
  /** The next page of recorded steps, the answer to `nextRecordedSteps` (F-07). */
  z.object({
    type: z.literal("recordedSteps"),
    steps: z.array(WorkerRecordedStepSchema).max(RECORDED_STEPS_PAGE_SIZE),
    more: z.boolean(),
  }),
  /** The steps of `stepsIntended { batch }` are stored: the worker may begin them. */
  z.object({ type: z.literal("intentsRecorded"), batch: z.int().nonnegative() }),
  z.object({
    type: z.literal("answer"),
    questionId: z.string().min(1),
    resolution: ConflictResolutionSchema,
    applyToAll: z.boolean(),
  }),
  /** The answer to a `choice` question of a plugin task. */
  z.object({ type: z.literal("choice"), questionId: z.string().min(1), choice: z.string().min(1) }),
  /** The answer to `storeRequest`: a JSON result, or the plugin error it failed with. */
  z.object({
    type: z.literal("storeResult"),
    requestId: z.int().nonnegative(),
    result: z.json().optional(),
    error: z.object({ code: z.string(), message: z.string() }).optional(),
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
  /** Asks for the next page of recorded steps, only while `start` or a page said `more`. */
  z.object({ type: z.literal("nextRecordedSteps") }),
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
  z.object({ type: z.literal("stepsDone"), steps: z.array(WorkerStepSchema).min(1) }),
  /**
   * Steps about to begin (brief 7.4). The worker changes nothing for them until the supervisor has
   * stored them and answered `intentsRecorded` with the same `batch`.
   */
  z.object({
    type: z.literal("stepsIntended"),
    batch: z.int().nonnegative(),
    steps: z.array(WorkerIntendedStepSchema).min(1),
  }),
  /**
   * The file of a download job begins (ADR-0033): its bytes follow on binary stream `stream` of this
   * link, which ends normally when the file is complete and aborts when the job fails or is
   * cancelled. At most one per job.
   */
  z.object({ type: z.literal("download"), stream: z.int().nonnegative() }),
  z.object({ type: z.literal("question"), question: JobQuestionSchema }),
  z.object({
    type: z.literal("log"),
    level: z.enum(["debug", "info", "warn", "error"]),
    message: z.string(),
    fields: z.record(z.string(), z.unknown()).optional(),
  }),
  /** Plugin key-value data or settings for the running plugin task; answered by `storeResult`. */
  z.object({
    type: z.literal("storeRequest"),
    requestId: z.int().nonnegative(),
    request: PluginStoreRequestSchema,
  }),
  z.object({
    type: z.literal("result"),
    status: z.enum(["succeeded", "failed", "cancelled"]),
    result: JobResultSchema.optional(),
    error: ErrorBodySchema.optional(),
    /** What a succeeded plugin task returned; the server validates and stores it. */
    pluginOutput: PluginTaskOutputSchema.optional(),
  }),
]);

export type WorkerRoot = z.infer<typeof WorkerRootSchema>;
export type WorkerPluginCode = z.infer<typeof WorkerPluginCodeSchema>;
export type WorkerJob = z.infer<typeof WorkerJobSchema>;
export type SupervisorToWorker = z.infer<typeof SupervisorToWorkerSchema>;
export type WorkerToSupervisor = z.infer<typeof WorkerToSupervisorSchema>;
export type WorkerStep = z.infer<typeof WorkerStepSchema>;
export type WorkerRecordedStep = z.infer<typeof WorkerRecordedStepSchema>;
export type WorkerIntendedStep = z.infer<typeof WorkerIntendedStepSchema>;
export type WriteFileStream = z.infer<typeof WriteFileStreamSchema>;
export type PluginStoreRequest = z.infer<typeof PluginStoreRequestSchema>;
export type PluginTaskOutput = z.infer<typeof PluginTaskOutputSchema>;
