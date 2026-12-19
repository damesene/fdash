import type { EntryName } from "./entry-name.ts";
import type { VfsPath } from "./vfs-path.ts";

export type EntryKind = "file" | "directory" | "symlink" | "other";

/** A file, directory, symlink or other item in a listing. */
export interface Entry {
  readonly path: VfsPath;
  readonly name: EntryName;
  readonly kind: EntryKind;
  /** Size in bytes; absent for directories and when unknown. */
  readonly size?: number;
  /** Modification time in whole milliseconds since the Unix epoch; negative before 1970. */
  readonly mtimeMs: number;
  /** POSIX mode bits, only when the root supports POSIX permissions. */
  readonly mode?: number;
  readonly isHidden: boolean;
  /**
   * Present for symlinks. `target` is set only when the link resolves inside the same root; a link
   * pointing outside every root or a broken link has no target.
   */
  readonly symlink?: { readonly target?: VfsPath };
}

/**
 * A directory item whose name cannot be represented as a {@link EntryName} (for example bytes that
 * are not valid UTF-8). It is shown to the user but no operation can address it.
 */
export interface UnsupportedEntry {
  /** Best-effort, lossy rendering of the name for display only. */
  readonly displayName: string;
  readonly reason: "invalidEncoding";
}

/** Result of listing a directory. */
export interface DirectoryListing {
  readonly entries: readonly Entry[];
  readonly unsupported: readonly UnsupportedEntry[];
}
