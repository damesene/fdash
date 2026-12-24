import type { BigIntStats } from "node:fs";
import { dirname } from "node:path";
import type { FsCalls } from "./fs-calls.ts";
import { isInside, joinOs, SEPARATOR, splitOs } from "./os-path.ts";

/** Links followed by {@link leadsOutside} before it gives up and answers "outside" (the safe side). */
const MAX_LINK_HOPS = 40;

const DOT = Buffer.from(".");
const DOT_DOT = Buffer.from("..");

/**
 * Whether a path below `realRoot` (its names as bytes), which does not resolve, goes through a link
 * out of the root: an ancestor that resolves outside, or a link (also a dangling one) whose target
 * lies outside. Used to answer `OUTSIDE_ROOT` instead of `NOT_FOUND` or `PERMISSION_DENIED`, which
 * would tell what exists outside the root (M1-05).
 */
export function leadsOutside(fs: FsCalls, realRoot: Buffer, names: readonly Buffer[]): Promise<boolean> {
  return walk(fs, realRoot, realRoot, names, MAX_LINK_HOPS);
}

/**
 * Walks `names` from `start` with `lstat` and `readlink` only, following every link (also dangling
 * ones and links inside a link's target) the way the kernel would. Answers whether the walk leaves
 * `realRoot` before it ends at something missing. Too many links count as outside.
 */
async function walk(
  fs: FsCalls,
  realRoot: Buffer,
  start: Buffer,
  names: readonly Buffer[],
  hops: number,
): Promise<boolean> {
  let current = start;
  for (let index = 0; index < names.length; index += 1) {
    const name = names[index];
    if (name === undefined || name.length === 0 || name.equals(DOT)) continue;
    const next = name.equals(DOT_DOT)
      ? Buffer.from(dirname(current.toString("latin1")), "latin1")
      : joinOs(current, name);
    if (!isInside(next, realRoot)) return true;
    let stats: BigIntStats;
    try {
      stats = await fs.lstat(next);
    } catch {
      return false; // Missing inside the root: an ordinary NOT_FOUND.
    }
    if (!stats.isSymbolicLink()) {
      current = next;
      continue;
    }
    if (hops <= 0) return true;
    const target = await fs.readlink(next).catch(() => undefined);
    if (target === undefined) return true;
    const remaining = names.slice(index + 1);
    if (target.at(0) !== SEPARATOR[0]) {
      return walk(fs, realRoot, current, [...splitOs(target), ...remaining], hops - 1);
    }
    // An absolute target: outside unless it names the root's real path or something below it.
    if (!isInside(target, realRoot)) return true;
    const below = splitOs(target.subarray(realRoot.length));
    return walk(fs, realRoot, realRoot, [...below, ...remaining], hops - 1);
  }
  return false;
}
