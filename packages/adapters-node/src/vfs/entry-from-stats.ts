import type { BigIntStats, Stats } from "node:fs";
import { type Entry, type EntryName, isHiddenName, type VfsPath } from "@fdash-app/domain";

/** What an entry takes from an `lstat`, with plain or bigint numbers. */
type EntryStats = Pick<
  Stats | BigIntStats,
  "isFile" | "isDirectory" | "isSymbolicLink" | "size" | "mtimeMs" | "mode"
>;

/**
 * The `Entry` of one item from its `lstat`. `symlink` is set for a link (with its target when it
 * resolves inside the root); `mode` only when the root reports POSIX permissions.
 */
export function entryFromStats(
  path: VfsPath,
  name: EntryName,
  stats: EntryStats,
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
    ...(kind === "file" ? { size: Number(stats.size) } : {}),
    mtimeMs: Math.floor(Number(stats.mtimeMs)),
    ...(posixPermissions ? { mode: Number(stats.mode) & 0o7777 } : {}),
    isHidden: isHiddenName(name),
    ...(symlink === undefined
      ? {}
      : { symlink: symlink.target === undefined ? {} : { target: symlink.target } }),
  };
}
