import { z } from "zod";
import {
  ConflictPolicySchema,
  IdSchema,
  PathSegmentSchema,
  TimestampSchema,
  VfsPathSchema,
} from "./common.ts";

/** One change of an edit in words, as the plugin tells it; nothing checks it (ADR-0049). */
export const EditChangeSchema = z.object({
  label: z.string(),
  /** Absent: there was nothing. */
  before: z.string().optional(),
  /** Absent: it is removed. */
  after: z.string().optional(),
});

/** What a preview says of the edit of an existing file (API 6.3.0, ADR-0049). */
export const FileEditSummarySchema = z.object({
  /** The size of the file the edit was made for, in bytes. */
  oldSize: z.int().nonnegative(),
  /** Bytes that the plan brings along. */
  newBytes: z.int().nonnegative(),
  /** Bytes that go to the disk while the edit is made. */
  bytesToWrite: z.int().nonnegative(),
  /**
   * How many names (hard links) the file has. With more than one it is left out of the job, unless the request
   * that starts it names the operation in `separateHardLinks`: the edit separates this name from the others.
   */
  hardLinks: z.int().nonnegative().optional(),
  /** The other files whose bytes go into this one, each once, such as a picture. */
  takesFrom: z.array(VfsPathSchema),
  /** What the plugin says it changes. The core cannot check these words. */
  changes: z.array(EditChangeSchema),
  /** The modification time stays, so a backup that compares size and time misses the edit. */
  keepsTime: z.boolean(),
});

export const OperationSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("mkdir"), path: VfsPathSchema }),
  z.object({ type: z.literal("copy"), from: VfsPathSchema, to: VfsPathSchema }),
  z.object({ type: z.literal("move"), from: VfsPathSchema, to: VfsPathSchema }),
  z.object({ type: z.literal("rename"), path: VfsPathSchema, newName: PathSegmentSchema }),
  z.object({ type: z.literal("delete"), path: VfsPathSchema }),
  /**
   * A small file the plan writes (brief 5.2). Its content never travels in a plan, job DTO or event
   * (P-13, API 5.0): only its size in bytes and its SHA-256 digest as lowercase hex. The worker that
   * writes it gets the bytes on a binary stream (`WorkerJob.writeFileStreams`).
   *
   * With `edit` it changes an existing file (a plugin's `edit-file`, ADR-0049): `size` is that of the
   * whole new file and `sha256` the digest of the bytes the plan brings along. It is no type of its own because a
   * client that does not know it could not read the plan; that client shows it as the write it is.
   */
  z.object({
    type: z.literal("writeFile"),
    path: VfsPathSchema,
    size: z.int().nonnegative(),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    edit: FileEditSummarySchema.optional(),
  }),
  /** Plugin code run in the job worker; writes only `declaredOutputs`, through core streams. */
  z.object({
    type: z.literal("pluginOperation"),
    pluginId: z.string().min(1),
    operationId: z.string().min(1),
    input: z.json(),
    inputs: z.array(VfsPathSchema),
    declaredOutputs: z.array(VfsPathSchema).min(1),
  }),
]);

export const PlanOriginSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("core") }),
  z.object({ kind: z.literal("plugin"), pluginId: z.string().min(1) }),
]);

export const PlanSchema = z.object({
  id: IdSchema,
  title: z.string(),
  origin: PlanOriginSchema,
  operations: z.array(OperationSchema),
  conflictPolicy: ConflictPolicySchema,
  requiresConfirmation: z.boolean(),
  /** When the pending plan expires if not accessed again; absent inside job records. */
  expiresAt: TimestampSchema.optional(),
});

/**
 * Most sources (or paths) one plan request may name (G30). A selection of a whole large folder is
 * sent as a list until the "all children except" form exists (G30, backlog); the plan routes accept
 * bodies up to `LARGE_BODY_LIMIT_BYTES` for it.
 */
export const MAX_PLAN_SOURCES = 50_000;

export const TransferPlanRequestSchema = z.object({
  kind: z.enum(["copy", "move"]),
  sources: z.array(VfsPathSchema).min(1).max(MAX_PLAN_SOURCES),
  targetDir: VfsPathSchema,
  conflictPolicy: ConflictPolicySchema,
});

export const CreateFolderPlanRequestSchema = z.object({
  parent: VfsPathSchema,
  /** A segment like those of paths, so a name with escaped bytes survives (G44). */
  name: PathSegmentSchema,
});

/**
 * A folder tree below `parent` in one plan (folders dropped from the computer): each entry of
 * `folders` is a path relative to `parent`, as segments; the folders between are created too.
 */
export const CreateFoldersPlanRequestSchema = z.object({
  parent: VfsPathSchema,
  folders: z.array(z.array(PathSegmentSchema).min(1)).min(1).max(MAX_PLAN_SOURCES),
});

export const RenamePlanRequestSchema = z.object({
  path: VfsPathSchema,
  /** A segment like those of paths: renaming keeps or sets bytes that are not UTF-8 (G44). */
  newName: PathSegmentSchema,
});

export const DeletePlanRequestSchema = z.object({
  paths: z.array(VfsPathSchema).min(1).max(MAX_PLAN_SOURCES),
});

export type FileEditSummaryDto = z.infer<typeof FileEditSummarySchema>;
export type OperationDto = z.infer<typeof OperationSchema>;
export type PlanDto = z.infer<typeof PlanSchema>;
