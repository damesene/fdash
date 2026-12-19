import { z } from "zod";
import { ConflictPolicySchema, IdSchema, TimestampSchema, VfsPathStringSchema } from "./common.ts";

export const OperationSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("mkdir"), path: VfsPathStringSchema }),
  z.object({ type: z.literal("copy"), from: VfsPathStringSchema, to: VfsPathStringSchema }),
  z.object({ type: z.literal("move"), from: VfsPathStringSchema, to: VfsPathStringSchema }),
  z.object({ type: z.literal("rename"), path: VfsPathStringSchema, newName: z.string().min(1) }),
  z.object({ type: z.literal("delete"), path: VfsPathStringSchema }),
  z.object({ type: z.literal("writeFile"), path: VfsPathStringSchema, contentBase64: z.base64() }),
  /** Plugin code run in the job worker; writes only `declaredOutputs`, through core streams. */
  z.object({
    type: z.literal("pluginOperation"),
    pluginId: z.string().min(1),
    operationId: z.string().min(1),
    input: z.json(),
    inputs: z.array(VfsPathStringSchema),
    declaredOutputs: z.array(VfsPathStringSchema).min(1),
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

export const TransferPlanRequestSchema = z.object({
  kind: z.enum(["copy", "move"]),
  sources: z.array(VfsPathStringSchema).min(1),
  targetDir: VfsPathStringSchema,
  conflictPolicy: ConflictPolicySchema,
});

export const CreateFolderPlanRequestSchema = z.object({
  parent: VfsPathStringSchema,
  name: z.string().min(1),
});

export const RenamePlanRequestSchema = z.object({
  path: VfsPathStringSchema,
  newName: z.string().min(1),
});

export const DeletePlanRequestSchema = z.object({
  paths: z.array(VfsPathStringSchema).min(1),
});

export type OperationDto = z.infer<typeof OperationSchema>;
export type PlanDto = z.infer<typeof PlanSchema>;
