// Generated from packages/contracts/wit by tooling/wit-codegen (ADR-0023). Do not edit:
// change the WIT and run `pnpm gen:plugin-runtime`.

/**
 * JSON text. On the JSON-RPC transport and for JavaScript plugins it is an embedded JSON value;
 * a WebAssembly component receives and returns the text.
 */
export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

/**
 * A binary stream on the process link (ADR-0014). File content never travels in a message: a
 * message names the stream and the bytes follow on it, read and written through `bytes`.
 */
export type StreamId = number;

/** One call from the host into the plugin. Host functions that act for a call take its id. */
export type CallId = number;

/** A mounted file (an archive opened as a folder), numbered by the host. */
export type MountId = number;

/** Milliseconds since the Unix epoch; negative before 1970. */
export type TimeMs = number;

/**
 * Why a call failed. Expected failures are values: every request returns `result<_, plugin-error>`.
 * This list cannot grow within a line of the plugin API: a component is linked with exactly these values.
 *
 * - `noSpace`: No room is left on the disk, or a quota is used up.
 * - `busy`: Another program holds the item. The same call may succeed later.
 * - `changed`: The file or archive is not what it was when it was opened.
 */
export type ErrorCode =
  | "notFound"
  | "alreadyExists"
  | "notADirectory"
  | "permissionDenied"
  | "invalidInput"
  | "unsupported"
  | "cancelled"
  | "timeout"
  | "ioError"
  | "noSpace"
  | "busy"
  | "changed"
  | "pluginError";

export interface PluginError {
  code: ErrorCode;
  /** Readable text for the user; never file content or secrets. */
  message: string;
  details?: JsonValue | undefined;
}

/** Who a call acts for (ADR-0020). Always the owner in v1. */
export interface Caller {
  userId: string;
  displayName: string;
}

/** Passed as the first argument of every guest call that acts for a user. */
export interface CallInfo {
  id: CallId;
  caller: Caller;
}

/**
 * One name. Text when the name is valid UTF-8, otherwise the raw bytes in base64 (ADR-0004).
 * Names are never normalised and compared exactly.
 */
export type PathSegment = { tag: "text"; val: string } | { tag: "bytes"; val: string };

/**
 * A file opened as a folder on the way to a path: the file, relative to the previous step (the
 * root for the first step), and the provider that opened it (`<plugin-id>.<provider-id>`).
 */
export interface MountStep {
  source: PathSegment[];
  providerId: string;
}

/**
 * A location in fdash: a configured root, the chain of opened files leading into it (empty
 * outside archives) and the names below the last one. The flat form of the core `VfsPath`
 * (WIT types cannot nest); plugins never see OS paths and never join names into strings.
 */
export interface VfsPath {
  rootId: string;
  mounts: MountStep[];
  segments: PathSegment[];
}

export type EntryKind = "file" | "directory" | "symlink" | "other";

export interface Entry {
  name: PathSegment;
  kind: EntryKind;
  size?: number | undefined;
  mtimeMs?: TimeMs | undefined;
  /** Number of direct children of a directory, when known. */
  childCount?: number | undefined;
  /**
   * Whether fdash may change what is in the folder: `false` in a root that is read-only. Only
   * `files.stat` of a task says it, and only of a folder. It is about fdash's configuration, not
   * about the rights of the operating system.
   */
  writable?: boolean | undefined;
}

/** One page of a folder. More entries follow while `cursor` is present. */
export interface Listing {
  entries: Entry[];
  cursor?: string | undefined;
}

export type ConflictPolicy = "ask" | "overwrite" | "skip" | "rename" | "overwriteIfNewer";

export interface MkdirOp {
  path: VfsPath;
}

export interface TransferOp {
  from: VfsPath;
  to: VfsPath;
}

export interface RenameOp {
  path: VfsPath;
  newName: PathSegment;
}

export interface DeleteOp {
  path: VfsPath;
}

/** Small file content inside a plan (at most 1 MiB, such as an `.nfo`). */
export type FileContent = { tag: "text"; val: string } | { tag: "base64"; val: string };

export interface WriteFileOp {
  path: VfsPath;
  content: FileContent;
}

/** Some bytes of a file, by their SHA-256 digest as 64 lowercase hex digits. */
export interface FilePart {
  offset: number;
  length: number;
  sha256: string;
}

/** The file an edit was made for. A file that is something else by now is left alone. */
export interface ExpectedFile {
  size: number;
  /** As `files.stat` told it. */
  mtimeMs: TimeMs;
  /** Parts the plugin has read. Every byte that the edit drops must lie in one of them. */
  parts: FilePart[];
}

/** Bytes of the edited file as it is. */
export interface OldPiece {
  offset: number;
  length: number;
}

/** Zero bytes, such as the padding between tags and music. */
export interface ZerosPiece {
  length: number;
}

/** Bytes of another file, such as a picture to embed. */
export interface OtherFilePiece {
  path: VfsPath;
  part: FilePart;
}

export type EditPiece =
  | { tag: "old"; val: OldPiece }
  /** Bytes that come with the plan; all of an edit together at most `jobs.maxWriteFileKilobytes` (1 MiB). */
  | { tag: "new"; val: FileContent }
  | { tag: "zeros"; val: ZerosPiece }
  | { tag: "file"; val: OtherFilePiece };

/** One change in words, for people: "Title", what it was and what it will be. */
export interface EditChange {
  label: string;
  /** Absent: there was nothing. */
  before?: string | undefined;
  /** Absent: it is removed. */
  after?: string | undefined;
}

/**
 * The new content of an existing file, told as what the whole file is afterwards (API 0.6.1, capability
 * `plan.edit-file`, ADR-0049). The core makes it safely; the old file stays until the new one is complete.
 */
export interface EditFileOp {
  path: VfsPath;
  expected: ExpectedFile;
  /** The new file from its first byte to its last. Old pieces keep their order and never overlap. */
  pieces: EditPiece[];
  changes: EditChange[];
  /** Keep the modification time. A backup that compares size and time then misses the edit. */
  keepTime: boolean;
}

/**
 * A step that runs this plugin's operation (manifest `contributes.operations`) in a job. The
 * plugin writes only `declared-outputs`, through streams the core opens and finalises.
 */
export interface PluginOperationOp {
  operationId: string;
  input: JsonValue;
  inputs: VfsPath[];
  declaredOutputs: VfsPath[];
}

export type Operation =
  | { tag: "mkdir"; val: MkdirOp }
  | { tag: "copy"; val: TransferOp }
  | { tag: "move"; val: TransferOp }
  | { tag: "rename"; val: RenameOp }
  | { tag: "delete"; val: DeleteOp }
  | { tag: "writeFile"; val: WriteFileOp }
  | { tag: "pluginOperation"; val: PluginOperationOp }
  /** API 0.6.1, capability `plan.edit-file`. */
  | { tag: "editFile"; val: EditFileOp };

/**
 * A path below the folder chosen when a waiting job starts (`plan-template`); no segments: that
 * folder itself.
 */
export interface TargetPath {
  segments: PathSegment[];
}

/**
 * A plugin operation of a `plan-template`: its inputs are fixed, its outputs lie below the
 * folder chosen at Start.
 */
export interface TemplateOperation {
  operationId: string;
  input: JsonValue;
  inputs: VfsPath[];
  declaredOutputs: TargetPath[];
}

/**
 * A job that waits for Start (API 0.2, capability `jobs.drafts`, ADR-0027): the core keeps it
 * as a not-started job; Start runs it as a plan into the folder shown then, without a preview,
 * with `conflict-policy`. `title` is the job's label and the plan's title.
 */
export interface PlanTemplate {
  title: string;
  operations: TemplateOperation[];
  conflictPolicy: ConflictPolicy;
}

/** A plan proposed by a plugin. The core validates it and always shows the preview. */
export interface Plan {
  title: string;
  operations: Operation[];
  conflictPolicy: ConflictPolicy;
}

export type ColumnKind = "text" | "number" | "date" | "badge";

export interface ReportColumn {
  id: string;
  title: string;
  kind: ColumnKind;
}

/** A table the core renders. `rows` is a JSON array of objects keyed by column id. */
export interface Report {
  title?: string | undefined;
  columns: ReportColumn[];
  rows: JsonValue;
}

export type LogLevel = "debug" | "info" | "warn" | "error";

export type KvScope = "global" | "user";

/**
 * - `write`: Write the bytes into `stream`; the core renames the file into place when the stream ends.
 * - `skip`: The plan's conflict policy skips this item: abort the stream and go on.
 */
export type OutputDecision = "write" | "skip";

export type ProgressPhase = "scanning" | "working";

export interface ProgressUpdate {
  phase?: ProgressPhase | undefined;
  itemsDone?: number | undefined;
  itemsTotal?: number | undefined;
  bytesDone?: number | undefined;
  bytesTotal?: number | undefined;
  /** What is being worked on, for display. */
  current?: string | undefined;
}

export interface Choice {
  id: string;
  label: string;
}

/** A question to the user; the job waits (`waitingInput`) until it is answered. */
export interface Question {
  title: string;
  message: string;
  choices: Choice[];
  defaultChoice?: string | undefined;
  /** Optional JSON Schema form shown with the question (brief 8.6 subset). */
  form?: JsonValue | undefined;
}

export interface Answer {
  choice: string;
  formValues?: JsonValue | undefined;
}

export interface HttpHeader {
  name: string;
  value: string;
}

export interface HttpRequest {
  method: string;
  url: string;
  headers: HttpHeader[];
  /** Always text. */
  body?: string | undefined;
  timeoutMs?: number | undefined;
}

/** The body always arrives on a stream; consume or cancel it. */
export interface HttpResponse {
  status: number;
  headers: HttpHeader[];
  body: StreamId;
}

/**
 * Where the plugin code runs (brief 8.1).
 *
 * - `host`: The plugin host: short calls (commands, columns, settings, browsing mounts).
 * - `task`: A job worker running a plugin task.
 * - `sandbox`: A plugin sandbox started by a plan job (copy out of a mount, plugin operations).
 */
export type RunContext = "host" | "task" | "sandbox";

export interface HostHello {
  /** fdash build, for messages and diagnostics only. */
  hostVersion: string;
  /** Versions of this interface (`fdash:plugin`) the host implements, newest first. */
  apiVersions: string[];
  /** Capabilities the host offers in this context; unknown names are ignored. */
  capabilities: string[];
  context: RunContext;
  pluginId: string;
}

export interface HelloReply {
  /** Version of this interface the plugin was built against. */
  apiVersion: string;
  /** Without these the plugin cannot work; the host stops it with a clear message. */
  requires: string[];
  /** Used when present; the plugin degrades without them. */
  uses: string[];
}

export interface Activation {
  /** The activation event that started the plugin (`onCommand:<id>`, `onColumn:<id>`, ...). */
  event: string;
}

export interface CommandRequest {
  commandId: string;
  selection: VfsPath[];
  /** The folder shown in the active panel; absent in the roots overview. */
  cwd?: VfsPath | undefined;
  /** `single` or `dual` today; a string so new layouts need no new interface version. */
  layout: string;
  /** `fine` or `coarse`. */
  pointer: string;
  /** Values of the form an earlier `open-form` action showed. */
  formValues?: JsonValue | undefined;
  /** `context` of that `open-form` action. */
  formContext?: JsonValue | undefined;
}

export type MessageLevel = "info" | "warning" | "error";

export interface Message {
  level: MessageLevel;
  text: string;
}

/** A JSON Schema form (brief 8.6 subset); submitting it invokes `submit-command`. */
export interface FormRequest {
  title: string;
  schema: JsonValue;
  initialValues?: JsonValue | undefined;
  submitCommand: string;
  context?: JsonValue | undefined;
}

/** Starts a task of this plugin as a `pluginTask` job. */
export interface TaskStart {
  taskId: string;
  input: JsonValue;
  label?: string | undefined;
}

export type Action =
  | { tag: "none" }
  | { tag: "showMessage"; val: Message }
  | { tag: "openForm"; val: FormRequest }
  | { tag: "startTask"; val: TaskStart }
  /** Always previewed before it runs. */
  | { tag: "submitPlan"; val: Plan }
  | { tag: "openPath"; val: VfsPath }
  /** A job that waits for Start (API 0.2; the plugin requires or uses `jobs.drafts`). */
  | { tag: "createDraft"; val: PlanTemplate };

export interface ColumnEntry {
  path: VfsPath;
  kind: EntryKind;
  size?: number | undefined;
  mtimeMs?: TimeMs | undefined;
}

export interface TaskRequest {
  taskId: string;
  input: JsonValue;
}

/** The plan is always previewed; the report is shown as a table. */
export interface TaskResult {
  plan?: Plan | undefined;
  report?: Report | undefined;
}

export interface MountRequest {
  mount: MountId;
  /** The provider id from the manifest, without the plugin id. */
  providerId: string;
  sourceName: PathSegment;
  sourceSize: number;
}

export interface MountInfo {
  /** Entries of the mount's root, when cheap to give with the open. */
  root?: Listing | undefined;
}

/**
 * From the manifest's `output` of the operation.
 *
 * - `download`: The operation packs its inputs into one file the core streams to a browser (API 0.3, the manifest's `download` role, capability `operation.download`, ADR-0033). `outputs` holds one path that is only the file name: `root-id` empty, no mount steps, the name as its one segment. The plugin writes it with `outputs.begin` like a file output; `outputs.mkdir` fails.
 */
export type OutputKind = "file" | "directory" | "download";

export interface OperationRequest {
  operationId: string;
  input: JsonValue;
  inputs: VfsPath[];
  outputs: VfsPath[];
  outputKind: OutputKind;
}

export type RasterFormat = "webp" | "jpeg" | "png";

export interface RenditionRequest {
  /** The rendition id from the manifest, without the plugin id. */
  renditionId: string;
  /** The file, read with `source.read` under this id while the call runs. */
  source: MountId;
  sourceName: PathSegment;
  sourceSize: number;
  /** The longest edge of the image, at most; a smaller image is never enlarged. */
  maxEdge: number;
  /** Formats the core accepts, preferred first. */
  formats: RasterFormat[];
}

export interface Placeholder {
  /** `thumbhash` (a ThumbHash in base64); other formats may follow. */
  format: string;
  value: string;
}

/** A size in pixels. */
export interface PixelSize {
  width: number;
  height: number;
}

export interface Rendition {
  format: RasterFormat;
  width: number;
  height: number;
  /**
   * The source image's own size, when the plugin read it (the viewer zooms by it and loads the
   * original only when it is larger than the rendition).
   */
  sourceSize?: PixelSize | undefined;
  placeholder?: Placeholder | undefined;
  /** The image bytes on a stream the plugin opened with `bytes.open` for this call. */
  bytes: StreamId;
}
