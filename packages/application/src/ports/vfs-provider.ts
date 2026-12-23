import type {
  DirectoryListing,
  DomainError,
  Entry,
  Result,
  RootCapabilities,
  VfsPath,
} from "@fdash-app/domain";
import type { CancellationSignal } from "./cancellation-signal.ts";

/**
 * A stream of bytes. Consumers may stop early; providers must release resources when they do. A
 * failure after the source was handed out (the file was replaced, shrank, or became unreadable)
 * can only be thrown: it is a {@link ByteSourceError} carrying the `DomainError`, so a transport
 * that has not sent anything yet can still answer with a proper error.
 */
export type ByteSource = AsyncIterable<Uint8Array>;

/** The failure of a {@link ByteSource} while it is read. */
export class ByteSourceError extends Error {
  readonly error: DomainError;

  constructor(error: DomainError) {
    super(error.message);
    this.name = "ByteSourceError";
    this.error = error;
  }
}

/** Inclusive start, exclusive end, in bytes. `end` absent means "to the end of the file". */
export interface ByteRange {
  readonly start: number;
  readonly end?: number;
}

/** Options of {@link VfsProvider.list}. */
export interface ListOptions {
  readonly signal?: CancellationSignal;
  /** Token from the previous page. */
  readonly cursor?: string;
  /** Upper bound of entries per page; v1 providers may ignore it and return everything. */
  readonly limit?: number;
}

/**
 * Keeps a mutation inside a directory: no existing item between `confineTo` and the mutated path
 * (and the path itself, for writes) may be a symlink. Checked when the item is created and again at
 * the final rename, without following links (`lstat`, `O_NOFOLLOW`). Plugin operation outputs use it,
 * because the names they create come from untrusted archive content.
 */
export interface Confinement {
  readonly confineTo?: VfsPath;
}

/** Options of {@link VfsProvider.write}. */
export interface WriteOptions extends Confinement {
  /** Without it an existing target fails with `ALREADY_EXISTS`. A directory is never replaced. */
  readonly overwrite: boolean;
  readonly signal?: CancellationSignal;
  /** Modification time to set on the written file (copies preserve mtime, brief 7.5). */
  readonly mtimeMs?: number;
  /**
   * POSIX mode bits to set. Applied only when the root has `supportsPosixPermissions`; silently
   * ignored otherwise ("preserve mode where the provider supports it", brief 7.5).
   */
  readonly mode?: number;
}

/**
 * Access to the files of one root.
 *
 * Promises:
 * - `root` is the root directory this provider serves (a configured root or a mount); every path
 *   it accepts has the same `rootKey`.
 * - A name the platform cannot store (`/` in a POSIX name, reserved names on Windows) fails with
 *   `INVALID_NAME`; names are never joined into text without this check. Names with escaped bytes
 *   are written as their original bytes (`entryNameToBytes`).
 * - Every path is resolved inside the root. A path that escapes it (for example through a symlink
 *   swapped in on disk) fails with `OUTSIDE_ROOT`; this is re-checked on every call.
 * - Platform rules (reserved names, case-insensitive collisions, length limits) are enforced here and
 *   reported as `INVALID_NAME`.
 * - Mutations on a root without the `writable` capability fail with `ROOT_READ_ONLY`.
 * - Expected failures are returned, never thrown. Typical codes: `NOT_FOUND`, `NOT_A_DIRECTORY`,
 *   `ALREADY_EXISTS`, `PERMISSION_DENIED`, `NO_SPACE`, `IO_ERROR`, `CANCELLED`.
 *
 * Mutation primitives are used by the job runtime and by uploads only; use cases never mutate
 * through them directly.
 */
export interface VfsProvider {
  /** The root directory this provider serves (configured root or mount); see the promises. */
  readonly root: VfsPath;

  capabilities(): RootCapabilities;

  /**
   * Lists a directory, one page at a time (v1: all at once, `complete: true`). Order is
   * unspecified. An aborted signal yields `CANCELLED`; an unknown or stale cursor
   * `VALIDATION_ERROR`.
   */
  list(dir: VfsPath, options?: ListOptions): Promise<Result<DirectoryListing, DomainError>>;

  /**
   * Metadata of one item without following a final symlink. For a symlink, `Entry.symlink.target`
   * carries the target when it resolves inside this root (the copy step uses it to recreate links).
   * `Entry.identity` is filled when the provider can tell which item it is, `Entry.born` when it
   * knows its creation time.
   */
  stat(path: VfsPath): Promise<Result<Entry, DomainError>>;

  /**
   * `Entry.identity` of the folder `dir` (links on the way followed) and then of every folder above
   * it, as far as the provider can see, also above its root. A folder that would be copied or moved
   * into one of them goes into itself, whatever paths name the two. Empty when it cannot tell.
   */
  folderLineage(dir: VfsPath): Promise<Result<readonly string[], DomainError>>;

  /** Reads a file, optionally a byte range. A directory fails with `VALIDATION_ERROR`. */
  read(path: VfsPath, range?: ByteRange): Promise<Result<ByteSource, DomainError>>;

  /** Free bytes on the root's volume, or `undefined` when the provider cannot tell. */
  freeSpace(): Promise<Result<number | undefined, DomainError>>;

  /** Creates one directory; the parent must exist. Existing target: `ALREADY_EXISTS`. */
  mkdir(path: VfsPath, options?: Confinement): Promise<Result<void, DomainError>>;

  /**
   * Writes a file from a stream. On failure no partially written target is left under `path`
   * (callers that need an atomic replace write to a partial file and `rename` it, brief 7.5). An
   * error the storage reports only when the file is closed fails the write too.
   */
  write(path: VfsPath, data: ByteSource, options: WriteOptions): Promise<Result<void, DomainError>>;

  /**
   * Creates a symlink at `path` pointing to `target`, which must be in this root (links to other roots
   * or outside every root are skipped by the job runtime with a warning, brief 7.5). Fails with
   * `UNSUPPORTED` when the root lacks `supportsSymlinks`, `ALREADY_EXISTS` when `path` exists.
   */
  symlink(path: VfsPath, target: VfsPath): Promise<Result<void, DomainError>>;

  /**
   * Renames or moves an item within this root. Without `overwrite` an existing target fails with
   * `ALREADY_EXISTS`; moving a directory into itself fails with `CYCLE`. An item renamed onto its
   * own entry stays as it is; onto another hard link of the same file, only the target name stays.
   * Atomic on local storage.
   * Moves between roots go through `RootRegistry.renameAcrossRoots`.
   */
  rename(
    from: VfsPath,
    to: VfsPath,
    options: { readonly overwrite: boolean } & Confinement,
  ): Promise<Result<void, DomainError>>;

  /**
   * Waits until the given items are on disk: the content of files, and the entries of all of them
   * in their folders. A move that copies calls it before it removes a source. Does nothing where
   * the storage has no such request.
   */
  sync(paths: readonly VfsPath[]): Promise<Result<void, DomainError>>;

  /** Removes a file, or a directory (recursively only with `recursive`). Permanent in v1. */
  remove(path: VfsPath, options: { readonly recursive: boolean }): Promise<Result<void, DomainError>>;

  /** Releases connections or handles (an SFTP session, for example). Idempotent. */
  dispose(): Promise<void>;
}
