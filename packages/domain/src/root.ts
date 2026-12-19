import type { RootId } from "./ids.ts";
import type { MountSpec } from "./mount.ts";

/** What a root supports. Rules that depend on the platform are expressed as capabilities. */
export interface RootCapabilities {
  readonly writable: boolean;
  readonly caseSensitive: boolean;
  readonly supportsSymlinks: boolean;
  readonly supportsPosixPermissions: boolean;
}

/**
 * A top-level location. Either configured by the administrator (typically a mounted volume) or a
 * temporary mount: a file opened as a folder by a plugin VFS provider (`mount` set). A mount is
 * read-only in v1; its label is the source file's name.
 */
export interface Root {
  readonly id: RootId;
  readonly label: string;
  readonly capabilities: RootCapabilities;
  readonly mount?: MountSpec;
}
