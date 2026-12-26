// Generated from packages/contracts/wit by tooling/wit-codegen (ADR-0023). Do not edit:
// change the WIT and run `pnpm gen:plugin-runtime`.

import type {
  Action,
  Activation,
  Answer,
  CallId,
  CallInfo,
  ColumnEntry,
  CommandRequest,
  Entry,
  HelloReply,
  HostHello,
  HttpRequest,
  HttpResponse,
  JsonValue,
  KvScope,
  Listing,
  LogLevel,
  MountId,
  MountInfo,
  MountRequest,
  OperationRequest,
  OutputDecision,
  PathSegment,
  ProgressUpdate,
  Question,
  Rendition,
  RenditionRequest,
  ScreenRequest,
  StreamId,
  TaskRequest,
  TaskResult,
  TimeMs,
  VfsPath,
} from "./plugin-runtime-types.ts";

/**
 * Structured logging; the host adds the plugin id and the job id.
 *
 * Host interface `log` (a plugin import).
 */
export interface HostLog {
  /** One-way. Never log file content or secrets. */
  write(level: LogLevel, message: string, fields?: JsonValue): void;
}

/**
 * The plugin's key-value store (ADR-0020): `global` is shared by the instance, `user` belongs to
 * the caller of the call `call`.
 *
 * Host interface `kv` (a plugin import).
 * Requests fail with a `PluginError` (a rejected promise, or an error thrown by a plugin).
 */
export interface HostKv {
  get(call: CallId, scope: KvScope, key: string): Promise<JsonValue | null>;
  set(call: CallId, scope: KvScope, key: string, value: JsonValue): Promise<void>;
  delete(call: CallId, scope: KvScope, key: string): Promise<void>;
  /** Keys in the scope, sorted, optionally only those starting with `prefix`. */
  list(call: CallId, scope: KvScope, prefix?: string): Promise<string[]>;
}

/**
 * The plugin's settings (manifest `contributes.settings`), secrets included; server side only.
 *
 * Host interface `settings` (a plugin import).
 * Requests fail with a `PluginError` (a rejected promise, or an error thrown by a plugin).
 */
export interface HostSettings {
  get(call: CallId): Promise<JsonValue>;
}

/**
 * The file a VFS provider opened (plugin host and plan jobs). It is read at any offset through
 * the core, also when it lies inside another mount; the plugin never gets an OS path.
 *
 * Host interface `source` (a plugin import).
 * Requests fail with a `PluginError` (a rejected promise, or an error thrown by a plugin).
 */
export interface HostSource {
  /** Up to `length` bytes from `offset` on a new stream; fewer only at the end of the file. */
  read(call: CallId, mount: MountId, offset: number, length: number): Promise<StreamId>;
}

/**
 * Read-only files: anything the plugin's `fs` permission allows in a task, only the inputs (and
 * items below them) in an operation.
 *
 * Host interface `files` (a plugin import).
 * Requests fail with a `PluginError` (a rejected promise, or an error thrown by a plugin).
 */
export interface HostFiles {
  stat(call: CallId, path: VfsPath): Promise<Entry>;
  listDir(call: CallId, path: VfsPath, cursor?: string): Promise<Listing>;
  /** The file's bytes from `offset` (default 0), at most `length` (default: to the end). */
  read(call: CallId, path: VfsPath, offset?: number, length?: number): Promise<StreamId>;
}

/**
 * Writing the declared outputs of a plugin operation (plan jobs only).
 *
 * Host interface `outputs` (a plugin import).
 * Requests fail with a `PluginError` (a rejected promise, or an error thrown by a plugin).
 */
export interface HostOutputs {
  /** Creates a directory below a directory output. */
  mkdir(call: CallId, path: VfsPath): Promise<void>;
  /**
   * Starts one output file. `stream` is a stream the plugin opened with `bytes.open` for this
   * call; the core writes it into a partial file and resolves conflicts first.
   */
  begin(call: CallId, path: VfsPath, stream: StreamId, mtimeMs?: TimeMs): Promise<OutputDecision>;
}

/**
 * Progress and questions of a task or an operation (jobs only).
 *
 * Host interface `job` (a plugin import).
 * Requests fail with a `PluginError` (a rejected promise, or an error thrown by a plugin).
 */
export interface HostJob {
  /** One-way; the host throttles and doubles as the heartbeat. */
  progress(call: CallId, update: ProgressUpdate): void;
  /** Fails with `cancelled` when the job is cancelled while waiting. */
  ask(call: CallId, question: Question): Promise<Answer>;
}

/**
 * HTTP for tasks, limited to the manifest's `permissions.network` hosts.
 *
 * Host interface `http` (a plugin import).
 * Requests fail with a `PluginError` (a rejected promise, or an error thrown by a plugin).
 */
export interface HostHttp {
  fetch(call: CallId, request: HttpRequest): Promise<HttpResponse>;
}

/**
 * Bytes of the streams named in messages. Implemented inside the plugin process by the runtime on
 * the process link; never a message itself. An outgoing stream is announced to the host when it is
 * opened, so the host reads it while the plugin writes.
 *
 * Host interface `bytes` (a plugin import, local to the plugin process).
 * Requests fail with a `PluginError` (a rejected promise, or an error thrown by a plugin).
 */
export interface HostBytes {
  /** Opens an outgoing stream for the call `call` (a `vfs.read` result, an output). */
  open(call: CallId): Promise<StreamId>;
  /** The next chunk of an incoming stream, at most `max-bytes`; empty at the end. */
  read(stream: StreamId, maxBytes: number): Promise<Uint8Array>;
  /** Stops reading an incoming stream; its remaining bytes are dropped. */
  cancel(stream: StreamId): void;
  /** Appends to an outgoing stream; waits while the reader is behind. */
  write(stream: StreamId, data: Uint8Array): Promise<void>;
  /** Ends an outgoing stream normally. */
  finish(stream: StreamId): Promise<void>;
  /** Ends an outgoing stream as failed. */
  abort(stream: StreamId): void;
}

/**
 * What a running `screens.run` and its user interface tell each other (API 0.6.1, plugin host only). The messages
 * and updates are `ScreenMessage` and `ScreenUpdate` of the contracts.
 *
 * Host interface `screen` (a plugin import).
 * Requests fail with a `PluginError` (a rejected promise, or an error thrown by a plugin).
 */
export interface HostScreen {
  /**
   * Waits for messages of the user interface and takes all there are; an empty list after `wait-ms` without one.
   * Fails with `cancelled` once the screen is closed. One at a time for each call.
   */
  next(call: CallId, waitMs?: number): Promise<JsonValue[]>;
  /** One-way: what changed on the screen. */
  update(call: CallId, update: JsonValue): void;
}

/**
 * Handshake and activation (ADR-0020). `hello` is the first call in every plugin process.
 *
 * Guest interface `lifecycle` (a plugin export).
 * Requests fail with a `PluginError` (a rejected promise, or an error thrown by a plugin).
 */
export interface GuestLifecycle {
  hello(hello: HostHello): HelloReply | Promise<HelloReply>;
  /** Plugin host only, once after `hello`, before any other call. */
  activate(activation: Activation): void | Promise<void>;
  /** Before the host stops (idle shutdown, disable, restart); short. */
  deactivate(): void | Promise<void>;
}

/**
 * Command handlers (manifest `contributes.commands`): short, they return an action.
 *
 * Guest interface `commands` (a plugin export).
 * Requests fail with a `PluginError` (a rejected promise, or an error thrown by a plugin).
 */
export interface GuestCommands {
  invoke(call: CallInfo, request: CommandRequest): Action | Promise<Action>;
}

/**
 * Column values (manifest `contributes.columns`), computed in batches and cached by the core.
 *
 * Guest interface `columns` (a plugin export).
 * Requests fail with a `PluginError` (a rejected promise, or an error thrown by a plugin).
 */
export interface GuestColumns {
  /** One value per entry, in order; JSON `null` for none. */
  compute(call: CallInfo, columnId: string, entries: ColumnEntry[]): JsonValue[] | Promise<JsonValue[]>;
}

/**
 * Long work in a job worker (manifest tasks): scanning, network lookups, analysis.
 *
 * Guest interface `tasks` (a plugin export).
 * Requests fail with a `PluginError` (a rejected promise, or an error thrown by a plugin).
 */
export interface GuestTasks {
  run(call: CallInfo, request: TaskRequest): TaskResult | Promise<TaskResult>;
}

/**
 * VFS providers (manifest `contributes.vfsProviders`): a file opened as a read-only folder. Runs
 * in the plugin host for browsing and in a plan job's sandbox for copying out. The host numbers the
 * mounts, reads the source for the plugin (`source.read`, also inside nested mounts) and closes idle
 * mounts with `close`. A provider keeps nothing between mounts.
 *
 * Guest interface `vfs` (a plugin export).
 * Requests fail with a `PluginError` (a rejected promise, or an error thrown by a plugin).
 */
export interface GuestVfs {
  open(call: CallInfo, request: MountRequest): MountInfo | Promise<MountInfo>;
  /** `path` is relative to the mount's root; empty for the root itself. */
  stat(call: CallInfo, mount: MountId, path: PathSegment[]): Entry | Promise<Entry>;
  listDir(call: CallInfo, mount: MountId, path: PathSegment[], cursor?: string): Listing | Promise<Listing>;
  /**
   * The bytes of a file, from `offset`, at most `length`, on a stream the plugin opened with
   * `bytes.open` for this call (announced at once, so the host reads while the plugin writes).
   */
  read(
    call: CallInfo,
    mount: MountId,
    path: PathSegment[],
    offset?: number,
    length?: number,
  ): StreamId | Promise<StreamId>;
  close(call: CallInfo, mount: MountId): void | Promise<void>;
}

/**
 * Plugin operations (manifest `contributes.operations`): a `plugin-operation` plan step in a
 * job's sandbox. Reads only `inputs` (`files`), writes only `outputs` (`outputs`).
 *
 * Guest interface `operations` (a plugin export).
 * Requests fail with a `PluginError` (a rejected promise, or an error thrown by a plugin).
 */
export interface GuestOperations {
  run(call: CallInfo, request: OperationRequest): void | Promise<void>;
}

/**
 * Renditions (manifest `contributes.renditions`, capability `renditions`, ADR-0034): a smaller
 * raster image of a file, made in the plugin host. The core numbers the file like a mount and
 * serves `source.read` of it until the call returns; the plugin answers the image on a stream and,
 * optionally, a placeholder computed from the small image it holds, so the file is decoded once.
 * Expected failures (`unsupported`, `invalid-input`: a broken, too large or unsupported file) are
 * remembered by the core until the file or the plugin changes.
 *
 * Guest interface `renditions` (a plugin export).
 * Requests fail with a `PluginError` (a rejected promise, or an error thrown by a plugin).
 */
export interface GuestRenditions {
  render(call: CallInfo, request: RenditionRequest): Rendition | Promise<Rendition>;
}

/**
 * Screens fdash draws from a description (manifest `contributes.screens`, API 0.6.1, capability
 * `screens`, ADR-0050). One call is one opened screen: it runs as long as the screen is open, takes what
 * happened with `screen.next` and tells what changed with `screen.update`.
 *
 * Guest interface `screens` (a plugin export).
 * Requests fail with a `PluginError` (a rejected promise, or an error thrown by a plugin).
 */
export interface GuestScreens {
  /** Ends when the screen is closed (the call is cancelled). An error is shown in place of the screen. */
  run(call: CallInfo, request: ScreenRequest): void | Promise<void>;
}

/** Everything the host offers a plugin (imports of the world `base`). */
export interface PluginHostImports {
  log: HostLog;
  kv: HostKv;
  settings: HostSettings;
  source: HostSource;
  files: HostFiles;
  outputs: HostOutputs;
  job: HostJob;
  http: HostHttp;
  bytes: HostBytes;
  screen: HostScreen;
}

/** What a plugin implements (exports of the world `plugin`); only the base world's exports are required. */
export interface PluginGuestExports {
  lifecycle: GuestLifecycle;
  commands?: GuestCommands;
  columns?: GuestColumns;
  tasks?: GuestTasks;
  vfs?: GuestVfs;
  operations?: GuestOperations;
  renditions?: GuestRenditions;
  screens?: GuestScreens;
}
