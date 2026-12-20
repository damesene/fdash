/**
 * DRAFT for M5: interfaces plugin server code programs against for archive-like plugins (brief
 * 8.5). Types only: `@fdash/plugin-sdk/server` re-exports them, the plugin host and the job worker
 * implement them without importing the SDK. Paths are strings: VfsPath wire format for core paths
 * (`/media/dir/a.txt`), and `/inner/path` inside a mounted archive. Plugins never see OS paths.
 * Failures are thrown (`Error` with a message); the core reports them as `PLUGIN_ERROR`.
 */

/** Cancellation as plugins see it (worker job cancel, closed mount, request timeout). */
export interface PluginAbortSignal {
  readonly aborted: boolean;
  onAbort(listener: () => void): void;
}

/** The file a VFS provider opens, readable at any offset (served by the core from the source root). */
export interface RandomAccessSource {
  readonly name: string;
  readonly size: number;
  /** Up to `length` bytes from `offset`; fewer only at the end of the file. */
  read(offset: number, length: number, signal?: PluginAbortSignal): Promise<Uint8Array>;
}

export interface PluginVfsEntry {
  readonly name: string;
  readonly kind: "file" | "directory" | "symlink" | "other";
  readonly size?: number;
  readonly mtimeMs?: number;
}

/** An opened archive: a read-only tree. Paths are `/` for its root and `/dir/file` below. */
export interface MountedVfs {
  list(path: string, signal?: PluginAbortSignal): Promise<readonly PluginVfsEntry[]>;
  stat(path: string, signal?: PluginAbortSignal): Promise<PluginVfsEntry>;
  /** Streams a file, optionally a byte range (`end` exclusive). */
  read(
    path: string,
    range?: { readonly start: number; readonly end?: number },
    signal?: PluginAbortSignal,
  ): AsyncIterable<Uint8Array>;
  /** Releases what `open` acquired. */
  close(): Promise<void>;
}

/**
 * A VFS provider (manifest `contributes.vfsProviders`). Runs in the plugin host for browsing and in
 * a job worker for transfers; it must not keep state between `open` calls.
 */
export interface VfsProviderImplementation {
  open(source: RandomAccessSource, signal: PluginAbortSignal): Promise<MountedVfs>;
}

/** Read-only access to the inputs of a plugin operation (and items below them). */
export interface PluginInputFs {
  list(path: string): Promise<readonly (PluginVfsEntry & { readonly path: string })[]>;
  stat(path: string): Promise<PluginVfsEntry & { readonly path: string }>;
  read(path: string, range?: { readonly start: number; readonly end?: number }): AsyncIterable<Uint8Array>;
}

/** A file being written; the core renames it into place after the operation succeeds. */
export interface PluginOutputStream {
  write(chunk: Uint8Array): Promise<void>;
  close(): Promise<void>;
}

/**
 * What a plugin operation (manifest `contributes.operations`) gets inside the job worker. Reads are
 * limited to `inputs`; writes go only to `outputs` (a file output exactly, a directory output for
 * any path below it), each through a core stream into a partial file. Conflicts with existing items
 * are resolved by the core with the plan's conflict policy before a stream is handed out.
 */
export interface PluginOperationContext {
  /** Who the operation runs for (D3); always the owner in v1. */
  readonly user: { readonly userId: string; readonly displayName: string };
  readonly input: unknown;
  readonly inputs: readonly string[];
  readonly outputs: readonly string[];
  readonly fs: PluginInputFs;
  openOutput(path: string, options?: { readonly mtimeMs?: number }): Promise<PluginOutputStream | "skipped">;
  /** Creates a directory below a directory output. */
  mkdir(path: string): Promise<void>;
  progress(update: {
    readonly bytesDone?: number;
    readonly bytesTotal?: number;
    readonly current?: string;
  }): void;
  log(level: "debug" | "info" | "warn" | "error", message: string): void;
  readonly signal: PluginAbortSignal;
}

export type PluginOperationImplementation = (context: PluginOperationContext) => Promise<void>;
