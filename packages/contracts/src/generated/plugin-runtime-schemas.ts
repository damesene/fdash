// Generated from packages/contracts/wit by tooling/wit-codegen (ADR-0023). Do not edit:
// change the WIT and run `pnpm gen:plugin-runtime`.

import { z } from "zod";

/** JSON form of {@link JsonValue}. */
export const JsonValueSchema = z.json();

/** JSON form of {@link StreamId}. */
export const StreamIdSchema = z.int().min(0).max(4294967295);

/** JSON form of {@link CallId}. */
export const CallIdSchema = z.int().min(0).max(4294967295);

/** JSON form of {@link MountId}. */
export const MountIdSchema = z.int().min(0).max(4294967295);

/** JSON form of {@link TimeMs}. */
export const TimeMsSchema = z.int();

/** JSON form of {@link ErrorCode}. */
export const ErrorCodeSchema = z.enum([
  "notFound",
  "alreadyExists",
  "notADirectory",
  "permissionDenied",
  "invalidInput",
  "unsupported",
  "cancelled",
  "timeout",
  "ioError",
  "noSpace",
  "busy",
  "changed",
  "pluginError",
]);

/** JSON form of {@link PluginError}. */
export const PluginErrorSchema = z.object({
  code: ErrorCodeSchema,
  message: z.string(),
  details: JsonValueSchema.optional(),
});

/** JSON form of {@link Caller}. */
export const CallerSchema = z.object({
  userId: z.string(),
  displayName: z.string(),
});

/** JSON form of {@link CallInfo}. */
export const CallInfoSchema = z.object({
  id: CallIdSchema,
  caller: CallerSchema,
});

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

/** JSON form of {@link EntryKind}. */
export const EntryKindSchema = z.enum(["file", "directory", "symlink", "other"]);

/** JSON form of {@link Entry}. */
export const EntrySchema = z.object({
  name: PathSegmentSchema,
  kind: EntryKindSchema,
  size: z.int().min(0).optional(),
  mtimeMs: TimeMsSchema.optional(),
  childCount: z.int().min(0).max(4294967295).optional(),
  writable: z.boolean().optional(),
});

/** JSON form of {@link Listing}. */
export const ListingSchema = z.object({
  entries: z.array(EntrySchema),
  cursor: z.string().optional(),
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

/** JSON form of {@link TargetPath}. */
export const TargetPathSchema = z.object({
  segments: z.array(PathSegmentSchema),
});

/** JSON form of {@link TemplateOperation}. */
export const TemplateOperationSchema = z.object({
  operationId: z.string(),
  input: JsonValueSchema,
  inputs: z.array(VfsPathSchema),
  declaredOutputs: z.array(TargetPathSchema),
});

/** JSON form of {@link PlanTemplate}. */
export const PlanTemplateSchema = z.object({
  title: z.string(),
  operations: z.array(TemplateOperationSchema),
  conflictPolicy: ConflictPolicySchema,
});

/** JSON form of {@link Plan}. */
export const PlanSchema = z.object({
  title: z.string(),
  operations: z.array(OperationSchema),
  conflictPolicy: ConflictPolicySchema,
});

/** JSON form of {@link ColumnKind}. */
export const ColumnKindSchema = z.enum(["text", "number", "date", "badge"]);

/** JSON form of {@link ReportColumn}. */
export const ReportColumnSchema = z.object({
  id: z.string(),
  title: z.string(),
  kind: ColumnKindSchema,
});

/** JSON form of {@link Report}. */
export const ReportSchema = z.object({
  title: z.string().optional(),
  columns: z.array(ReportColumnSchema),
  rows: JsonValueSchema,
});

/** JSON form of {@link LogLevel}. */
export const LogLevelSchema = z.enum(["debug", "info", "warn", "error"]);

/** JSON form of {@link KvScope}. */
export const KvScopeSchema = z.enum(["global", "user"]);

/** JSON form of {@link OutputDecision}. */
export const OutputDecisionSchema = z.enum(["write", "skip"]);

/** JSON form of {@link ProgressPhase}. */
export const ProgressPhaseSchema = z.enum(["scanning", "working"]);

/** JSON form of {@link ProgressUpdate}. */
export const ProgressUpdateSchema = z.object({
  phase: ProgressPhaseSchema.optional(),
  itemsDone: z.int().min(0).optional(),
  itemsTotal: z.int().min(0).optional(),
  bytesDone: z.int().min(0).optional(),
  bytesTotal: z.int().min(0).optional(),
  current: z.string().optional(),
});

/** JSON form of {@link Choice}. */
export const ChoiceSchema = z.object({
  id: z.string(),
  label: z.string(),
});

/** JSON form of {@link Question}. */
export const QuestionSchema = z.object({
  title: z.string(),
  message: z.string(),
  choices: z.array(ChoiceSchema),
  defaultChoice: z.string().optional(),
  form: JsonValueSchema.optional(),
});

/** JSON form of {@link Answer}. */
export const AnswerSchema = z.object({
  choice: z.string(),
  formValues: JsonValueSchema.optional(),
});

/** JSON form of {@link HttpHeader}. */
export const HttpHeaderSchema = z.object({
  name: z.string(),
  value: z.string(),
});

/** JSON form of {@link HttpRequest}. */
export const HttpRequestSchema = z.object({
  method: z.string(),
  url: z.string(),
  headers: z.array(HttpHeaderSchema),
  body: z.string().optional(),
  timeoutMs: z.int().min(0).max(4294967295).optional(),
});

/** JSON form of {@link HttpResponse}. */
export const HttpResponseSchema = z.object({
  status: z.int().min(0).max(65535),
  headers: z.array(HttpHeaderSchema),
  body: StreamIdSchema,
});

/** JSON form of {@link RunContext}. */
export const RunContextSchema = z.enum(["host", "task", "sandbox"]);

/** JSON form of {@link HostHello}. */
export const HostHelloSchema = z.object({
  hostVersion: z.string(),
  apiVersions: z.array(z.string()),
  capabilities: z.array(z.string()),
  context: RunContextSchema,
  pluginId: z.string(),
});

/** JSON form of {@link HelloReply}. */
export const HelloReplySchema = z.object({
  apiVersion: z.string(),
  requires: z.array(z.string()),
  uses: z.array(z.string()),
});

/** JSON form of {@link Activation}. */
export const ActivationSchema = z.object({
  event: z.string(),
});

/** JSON form of {@link CommandRequest}. */
export const CommandRequestSchema = z.object({
  commandId: z.string(),
  selection: z.array(VfsPathSchema),
  cwd: VfsPathSchema.optional(),
  layout: z.string(),
  pointer: z.string(),
  formValues: JsonValueSchema.optional(),
  formContext: JsonValueSchema.optional(),
});

/** JSON form of {@link MessageLevel}. */
export const MessageLevelSchema = z.enum(["info", "warning", "error"]);

/** JSON form of {@link Message}. */
export const MessageSchema = z.object({
  level: MessageLevelSchema,
  text: z.string(),
});

/** JSON form of {@link FormRequest}. */
export const FormRequestSchema = z.object({
  title: z.string(),
  schema: JsonValueSchema,
  initialValues: JsonValueSchema.optional(),
  submitCommand: z.string(),
  context: JsonValueSchema.optional(),
});

/** JSON form of {@link TaskStart}. */
export const TaskStartSchema = z.object({
  taskId: z.string(),
  input: JsonValueSchema,
  label: z.string().optional(),
});

/** JSON form of {@link Action}. */
export const ActionSchema = z.discriminatedUnion("tag", [
  z.object({ tag: z.literal("none") }),
  z.object({ tag: z.literal("showMessage"), val: MessageSchema }),
  z.object({ tag: z.literal("openForm"), val: FormRequestSchema }),
  z.object({ tag: z.literal("startTask"), val: TaskStartSchema }),
  z.object({ tag: z.literal("submitPlan"), val: PlanSchema }),
  z.object({ tag: z.literal("openPath"), val: VfsPathSchema }),
  z.object({ tag: z.literal("createDraft"), val: PlanTemplateSchema }),
]);

/** JSON form of {@link ColumnEntry}. */
export const ColumnEntrySchema = z.object({
  path: VfsPathSchema,
  kind: EntryKindSchema,
  size: z.int().min(0).optional(),
  mtimeMs: TimeMsSchema.optional(),
});

/** JSON form of {@link TaskRequest}. */
export const TaskRequestSchema = z.object({
  taskId: z.string(),
  input: JsonValueSchema,
});

/** JSON form of {@link TaskResult}. */
export const TaskResultSchema = z.object({
  plan: PlanSchema.optional(),
  report: ReportSchema.optional(),
});

/** JSON form of {@link MountRequest}. */
export const MountRequestSchema = z.object({
  mount: MountIdSchema,
  providerId: z.string(),
  sourceName: PathSegmentSchema,
  sourceSize: z.int().min(0),
});

/** JSON form of {@link MountInfo}. */
export const MountInfoSchema = z.object({
  root: ListingSchema.optional(),
});

/** JSON form of {@link OutputKind}. */
export const OutputKindSchema = z.enum(["file", "directory", "download"]);

/** JSON form of {@link OperationRequest}. */
export const OperationRequestSchema = z.object({
  operationId: z.string(),
  input: JsonValueSchema,
  inputs: z.array(VfsPathSchema),
  outputs: z.array(VfsPathSchema),
  outputKind: OutputKindSchema,
});

/** JSON form of {@link RasterFormat}. */
export const RasterFormatSchema = z.enum(["webp", "jpeg", "png"]);

/** JSON form of {@link RenditionRequest}. */
export const RenditionRequestSchema = z.object({
  renditionId: z.string(),
  source: MountIdSchema,
  sourceName: PathSegmentSchema,
  sourceSize: z.int().min(0),
  maxEdge: z.int().min(0).max(4294967295),
  formats: z.array(RasterFormatSchema),
});

/** JSON form of {@link Placeholder}. */
export const PlaceholderSchema = z.object({
  format: z.string(),
  value: z.string(),
});

/** JSON form of {@link PixelSize}. */
export const PixelSizeSchema = z.object({
  width: z.int().min(0).max(4294967295),
  height: z.int().min(0).max(4294967295),
});

/** JSON form of {@link Rendition}. */
export const RenditionSchema = z.object({
  format: RasterFormatSchema,
  width: z.int().min(0).max(4294967295),
  height: z.int().min(0).max(4294967295),
  sourceSize: PixelSizeSchema.optional(),
  placeholder: PlaceholderSchema.optional(),
  bytes: StreamIdSchema,
});
