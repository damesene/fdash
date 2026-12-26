// Generated from packages/contracts/wit by tooling/wit-codegen (ADR-0023). Do not edit:
// change the WIT and run `pnpm gen:plugin-runtime`.

import { z } from "zod";

/** JSON form of {@link JsonValue}. */
export const JsonValueSchema = z.json();

/** JSON form of {@link TimeMs}. */
export const TimeMsSchema = z.int();

/** JSON form of {@link PathSegment}. */
export const PathSegmentSchema = z.discriminatedUnion("tag", [
  z.object({ tag: z.literal("text"), val: z.string() }),
  z.object({ tag: z.literal("bytes"), val: z.string() }),
]);

/** JSON form of {@link MountStep}. */
export const MountStepSchema = z.object({
  source: z.array(PathSegmentSchema),
  providerId: z.string(),
});

/** JSON form of {@link VfsPath}. */
export const VfsPathSchema = z.object({
  rootId: z.string(),
  mounts: z.array(MountStepSchema),
  segments: z.array(PathSegmentSchema),
});

/** JSON form of {@link ConflictPolicy}. */
export const ConflictPolicySchema = z.enum(["ask", "overwrite", "skip", "rename", "overwriteIfNewer"]);

/** JSON form of {@link MkdirOp}. */
export const MkdirOpSchema = z.object({
  path: VfsPathSchema,
});

/** JSON form of {@link TransferOp}. */
export const TransferOpSchema = z.object({
  from: VfsPathSchema,
  to: VfsPathSchema,
});

/** JSON form of {@link RenameOp}. */
export const RenameOpSchema = z.object({
  path: VfsPathSchema,
  newName: PathSegmentSchema,
});

/** JSON form of {@link DeleteOp}. */
export const DeleteOpSchema = z.object({
  path: VfsPathSchema,
});

/** JSON form of {@link FileContent}. */
export const FileContentSchema = z.discriminatedUnion("tag", [
  z.object({ tag: z.literal("text"), val: z.string() }),
  z.object({ tag: z.literal("base64"), val: z.string() }),
]);

/** JSON form of {@link WriteFileOp}. */
export const WriteFileOpSchema = z.object({
  path: VfsPathSchema,
  content: FileContentSchema,
});

/** JSON form of {@link FilePart}. */
export const FilePartSchema = z.object({
  offset: z.int().min(0),
  length: z.int().min(0),
  sha256: z.string(),
});

/** JSON form of {@link ExpectedFile}. */
export const ExpectedFileSchema = z.object({
  size: z.int().min(0),
  mtimeMs: TimeMsSchema,
  parts: z.array(FilePartSchema),
});

/** JSON form of {@link OldPiece}. */
export const OldPieceSchema = z.object({
  offset: z.int().min(0),
  length: z.int().min(0),
});

/** JSON form of {@link ZerosPiece}. */
export const ZerosPieceSchema = z.object({
  length: z.int().min(0),
});

/** JSON form of {@link OtherFilePiece}. */
export const OtherFilePieceSchema = z.object({
  path: VfsPathSchema,
  part: FilePartSchema,
});

/** JSON form of {@link EditPiece}. */
export const EditPieceSchema = z.discriminatedUnion("tag", [
  z.object({ tag: z.literal("old"), val: OldPieceSchema }),
  z.object({ tag: z.literal("new"), val: FileContentSchema }),
  z.object({ tag: z.literal("zeros"), val: ZerosPieceSchema }),
  z.object({ tag: z.literal("file"), val: OtherFilePieceSchema }),
]);

/** JSON form of {@link EditChange}. */
export const EditChangeSchema = z.object({
  label: z.string(),
  before: z.string().optional(),
  after: z.string().optional(),
});

/** JSON form of {@link EditFileOp}. */
export const EditFileOpSchema = z.object({
  path: VfsPathSchema,
  expected: ExpectedFileSchema,
  pieces: z.array(EditPieceSchema),
  changes: z.array(EditChangeSchema),
  keepTime: z.boolean(),
});

/** JSON form of {@link PluginOperationOp}. */
export const PluginOperationOpSchema = z.object({
  operationId: z.string(),
  input: JsonValueSchema,
  inputs: z.array(VfsPathSchema),
  declaredOutputs: z.array(VfsPathSchema),
});

/** JSON form of {@link Operation}. */
export const OperationSchema = z.discriminatedUnion("tag", [
  z.object({ tag: z.literal("mkdir"), val: MkdirOpSchema }),
  z.object({ tag: z.literal("copy"), val: TransferOpSchema }),
  z.object({ tag: z.literal("move"), val: TransferOpSchema }),
  z.object({ tag: z.literal("rename"), val: RenameOpSchema }),
  z.object({ tag: z.literal("delete"), val: DeleteOpSchema }),
  z.object({ tag: z.literal("writeFile"), val: WriteFileOpSchema }),
  z.object({ tag: z.literal("pluginOperation"), val: PluginOperationOpSchema }),
  z.object({ tag: z.literal("editFile"), val: EditFileOpSchema }),
]);

/** JSON form of {@link Plan}. */
export const PlanSchema = z.object({
  title: z.string(),
  operations: z.array(OperationSchema),
  conflictPolicy: ConflictPolicySchema,
});
