import type { Stats } from "node:fs";
import { type Entry, type EntryName, isHiddenName, type VfsPath } from "@fdash-app/domain";

/**
 * The `Entry` of one item from its `lstat`. `symlink` is set for a link (with its target when it
 * resolves inside the root); `mode` only when the root reports POSIX permissions.
 */
export function entryFromStats(
  path: VfsPath,
  name: EntryName,
  stats: Stats,
  symlink: { readonly target: VfsPath | undefined } | undefined,
  posixPermissions: boolean,
): Entry {
  const kind = stats.isFile()
    ? "file"
    : stats.isDirectory()
      ? "directory"
      : stats.isSymbolicLink()
        ? "symlink"
        : "other";
  return {
    path,
    name,
    kind,
    ...(kind === "file" ? { size: stats.size } : {}),
    mtimeMs: Math.floor(stats.mtimeMs),
    ...(posixPermissions ? { mode: stats.mode & 0o7777 } : {}),
    isHidden: isHiddenName(name),
    ...(symlink === undefined
      ? {}
      : { symlink: symlink.target === undefined ? {} : { target: symlink.target } }),
  };
}
