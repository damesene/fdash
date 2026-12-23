import type { NameRules } from "./name-rules.ts";
import type { VfsPath } from "./vfs-path.ts";

/** What a root supports. Rules that depend on the platform are expressed as capabilities. */
export interface RootCapabilities {
  readonly writable: boolean;
  readonly caseSensitive: boolean;
  readonly supportsSymlinks: boolean;
  readonly supportsPosixPermissions: boolean;
  /**
   * Which names the root can store (G45); absent when it stores every valid entry name (a mount,
   * an in-memory root). A job checks the names it would write against them in its scan phase.
   */
  readonly nameRules?: NameRules;
}

/**
 * A top-level location: a configured root (typically a mounted volume) or a temporary mount, a file
 * opened as a folder by a plugin VFS provider (`path.mount` set). `path` is the root directory; its
 * `rootKey` identifies the root, its `rootId` names the configured root holding the data. A mount is
 * read-only in v1 and labelled with its source file's name.
 */
export interface Root {
  readonly path: VfsPath;
  readonly label: string;
  readonly capabilities: RootCapabilities;
}
