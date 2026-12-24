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
  /**
   * Number of direct children of a directory, hidden ones included. Present only for directories
   * whose provider counted them; absent when not computed (too many folders, time budget spent,
   * no permission, a symlink, or a provider that does not count).
   */
  readonly childCount?: number;
  /**
   * Which item this is on the machine that holds it (device and file number): equal for two paths
   * that lead to one item, also through different roots. Only `VfsProvider.stat` fills it, absent
   * when the provider cannot tell. Hard links of one file share it, so equal identities of files
   * still need `RootRegistry.sameEntry`. Never sent to a client.
   */
  readonly identity?: string;
  /**
   * When the item was created, in nanoseconds since 1970 as decimal text: a rename or an edit keeps
   * it, and it tells an item from a later one that got the file number of a deleted one, unless the
   * creation time can repeat (`StepIntent.weak`). Only `VfsProvider.stat` fills it. Never sent to a
   * client.
   */
  readonly born?: string;
  /**
   * `born` may be the time of the last change instead: they are equal, as for every item written at
   * once, and a filesystem that keeps no creation time reports that one in its place.
   */
  readonly bornUncertain?: true;
}

/**
 * One page of a directory listing (brief 9, envelope `{ entries, complete, cursor? }`). v1 providers
 * return everything at once with `complete: true`; clients already handle further pages, so paged
 * listings of huge directories need no contract change. Every name is representable (invalid UTF-8
 * bytes are escaped, `EntryName`), so no item is ever dropped.
 */
export interface DirectoryListing {
  readonly entries: readonly Entry[];
  readonly complete: boolean;
  /** Opaque token for the next page; present exactly when `complete` is false. */
  readonly cursor?: string;
}
