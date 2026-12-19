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

  /** Metadata of one item without following a final symlink. */
  stat(path: VfsPath): Promise<Result<Entry, DomainError>>;

  /** Reads a file, optionally a byte range. Fails with `NOT_A_DIRECTORY`-style errors for folders. */
  read(path: VfsPath, range?: ByteRange): Promise<Result<ByteSource, DomainError>>;

  /** Free bytes on the root's volume, or `undefined` when the provider cannot tell. */
  freeSpace(): Promise<Result<number | undefined, DomainError>>;

  /** Creates one directory; the parent must exist. Existing target: `ALREADY_EXISTS`. */
  mkdir(path: VfsPath): Promise<Result<void, DomainError>>;

  /**
   * Writes a file from a stream. Without `overwrite` an existing target fails with
   * `ALREADY_EXISTS`. On failure no partially written target is left under `path`.
   */
  write(
    path: VfsPath,
    data: ByteSource,
    options: { readonly overwrite: boolean; readonly signal?: CancellationSignal },
  ): Promise<Result<void, DomainError>>;

  /**
   * Renames or moves an item within this root (same provider). Without `overwrite` an existing
   * target fails with `ALREADY_EXISTS`. Atomic when both paths are on the same device.
   */
  rename(
    from: VfsPath,
    to: VfsPath,
    options: { readonly overwrite: boolean },
  ): Promise<Result<void, DomainError>>;

  /** Removes a file, or a directory (recursively only with `recursive`). Permanent in v1. */
  remove(path: VfsPath, options: { readonly recursive: boolean }): Promise<Result<void, DomainError>>;

  /** True when a rename between the two paths is a metadata operation (same device). */
  sameDevice(a: VfsPath, b: VfsPath): Promise<boolean>;
}
