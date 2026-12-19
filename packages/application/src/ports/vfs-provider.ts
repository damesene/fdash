import type {
  DirectoryListing,
  DomainError,
  Entry,
  Result,
  RootCapabilities,
  RootId,
  VfsPath,
} from "@fdash/domain";
import type { CancellationSignal } from "./cancellation-signal.ts";

/** A stream of bytes. Consumers may stop early; providers must release resources when they do. */
export type ByteSource = AsyncIterable<Uint8Array>;

/** Inclusive start, exclusive end, in bytes. `end` absent means "to the end of the file". */
export interface ByteRange {
  readonly start: number;
  readonly end?: number;
}

/** Options of {@link VfsProvider.write}. */
export interface WriteOptions {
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
  readonly rootId: RootId;

  capabilities(): RootCapabilities;

  /**
   * Lists a directory. Order is unspecified. Items whose names cannot be represented are returned
   * in `unsupported`. An aborted signal yields `CANCELLED`.
   */
  list(dir: VfsPath, signal?: CancellationSignal): Promise<Result<DirectoryListing, DomainError>>;

  /**
   * Metadata of one item without following a final symlink. For a symlink, `Entry.symlink.target`
   * carries the target when it resolves inside this root (the copy step uses it to recreate links).
   */
  stat(path: VfsPath): Promise<Result<Entry, DomainError>>;

  /** Reads a file, optionally a byte range. A directory fails with `VALIDATION_ERROR`. */
  read(path: VfsPath, range?: ByteRange): Promise<Result<ByteSource, DomainError>>;

  /** Free bytes on the root's volume, or `undefined` when the provider cannot tell. */
  freeSpace(): Promise<Result<number | undefined, DomainError>>;

  /** Creates one directory; the parent must exist. Existing target: `ALREADY_EXISTS`. */
  mkdir(path: VfsPath): Promise<Result<void, DomainError>>;

  /**
   * Writes a file from a stream. On failure no partially written target is left under `path`
   * (callers that need an atomic replace write to a partial file and `rename` it, brief 7.5).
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
   * `ALREADY_EXISTS`; moving a directory into itself fails with `CYCLE`. Atomic on local storage.
   * Moves between roots go through `RootRegistry.renameAcrossRoots`.
   */
  rename(
    from: VfsPath,
    to: VfsPath,
    options: { readonly overwrite: boolean },
  ): Promise<Result<void, DomainError>>;

  /** Removes a file, or a directory (recursively only with `recursive`). Permanent in v1. */
  remove(path: VfsPath, options: { readonly recursive: boolean }): Promise<Result<void, DomainError>>;

  /** Releases connections or handles (an SFTP session, for example). Idempotent. */
  dispose(): Promise<void>;
}
