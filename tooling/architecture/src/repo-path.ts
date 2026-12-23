import { relative, sep } from "node:path";

/**
 * The path from `from` to `to` with `/` between names on every system, as repository paths and
 * import specifiers are written (`node:path` answers backslashes on Windows).
 */
export function repoPath(from: string, to: string): string {
  return relative(from, to).replaceAll(sep, "/");
}
