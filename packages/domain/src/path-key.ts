import type { VfsPath } from "./vfs-path.ts";

/**
 * Comparison key for a path on a root with the given case sensitivity. On case-insensitive roots
 * (APFS, NTFS, most SMB shares) `A.txt` and `a.txt` are the same file, so conflict, cycle and
 * removed-path checks must compare them as equal.
 *
 * Case folding uses `toLowerCase()`, an approximation of what filesystems do (they differ in the
 * details, for example for some non-Latin scripts). It errs towards reporting a conflict.
 */
export function pathKey(path: VfsPath, caseSensitive: boolean): string {
  const text = path.toString();
  return caseSensitive ? text : text.toLowerCase();
}

/** `VfsPath.contains` with the root's case sensitivity. */
export function pathContains(ancestor: VfsPath, other: VfsPath, caseSensitive: boolean): boolean {
  if (ancestor.rootKey !== other.rootKey || ancestor.segments.length > other.segments.length) {
    return false;
  }
  return ancestor.segments.every((segment, index) => {
    const candidate = other.segments[index] ?? "";
    return caseSensitive ? segment === candidate : segment.toLowerCase() === candidate.toLowerCase();
  });
}
