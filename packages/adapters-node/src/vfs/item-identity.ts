import type { BigIntStats } from "node:fs";
import { lstat } from "node:fs/promises";
import { dirname } from "node:path";

/**
 * `Entry.identity` of a local item: its device and inode as text. Read with bigint stats, because a
 * Windows file id does not fit a floating point number. `undefined` where the filesystem reports no
 * inode, so nothing is ever compared by a made-up one.
 */
export function identityOf(stats: BigIntStats): string | undefined {
  return stats.ino === 0n ? undefined : `local:${stats.dev}:${stats.ino}`;
}

/**
 * `Entry.born` of a local item: its creation time in nanoseconds. Where a filesystem keeps none, Node
 * reports 0 or the change time instead, and a rename moves the change time; so a value equal to the
 * change time is left out, also for a new item whose creation time is real.
 */
export function bornOf(stats: Pick<BigIntStats, "birthtimeNs" | "ctimeNs">): string | undefined {
  const { birthtimeNs, ctimeNs } = stats;
  return birthtimeNs <= 0n || birthtimeNs === ctimeNs ? undefined : birthtimeNs.toString();
}

/** Bigint `lstat` of `path`, or `undefined` when it cannot be read (missing, denied, ...). */
export async function lstatExact(path: Buffer): Promise<BigIntStats | undefined> {
  try {
    return await lstat(path, { bigint: true });
  } catch {
    return undefined;
  }
}

/**
 * Identities of the folder at the real path `dir` and of every folder above it, up to the root of
 * the filesystem. One that cannot be read is left out.
 */
export async function lineageOf(dir: Buffer): Promise<string[]> {
  const lineage: string[] = [];
  let current = dir;
  for (;;) {
    const stats = await lstatExact(current);
    const identity = stats === undefined ? undefined : identityOf(stats);
    if (identity !== undefined) lineage.push(identity);
    const parent = Buffer.from(dirname(current.toString("latin1")), "latin1");
    if (parent.equals(current)) return lineage;
    current = parent;
  }
}
