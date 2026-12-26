// Generated from packages/contracts/wit by tooling/wit-codegen (ADR-0023). Do not edit:
// change the WIT and run `pnpm gen:plugin-runtime`.

/**
 * JSON text. On the JSON-RPC transport and for JavaScript plugins it is an embedded JSON value;
 * a WebAssembly component receives and returns the text.
 */
export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

/** Milliseconds since the Unix epoch; negative before 1970. */
export type TimeMs = number;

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
 * `plan.edit`, ADR-0049). The core makes it safely; the old file stays until the new one is complete.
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
  /** API 0.6.1, capability `plan.edit`. */
  | { tag: "editFile"; val: EditFileOp };

/** A plan proposed by a plugin. The core validates it and always shows the preview. */
export interface Plan {
  title: string;
  operations: Operation[];
  conflictPolicy: ConflictPolicy;
}
