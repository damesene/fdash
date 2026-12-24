import type { BigIntStats } from "node:fs";
import { dirname } from "node:path";
import type { Entry } from "@fdash-app/domain";
import type { FsCalls } from "./fs-calls.ts";
import { lstatOrUndefined } from "./lstat-or-undefined.ts";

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
 * change time is `bornUncertain`, also for an item written at once, whose creation time is real.
 */
export function bornOf({
  birthtimeNs,
  ctimeNs,
}: Pick<BigIntStats, "birthtimeNs" | "ctimeNs">): Pick<Entry, "born" | "bornUncertain"> {
  if (birthtimeNs <= 0n) return {};
  const born = birthtimeNs.toString();
  return birthtimeNs === ctimeNs ? { born, bornUncertain: true } : { born };
}

/**
 * Identities of the folder at the real path `dir` and of every folder above it, up to the root of
 * the filesystem. One that cannot be read is left out.
 */
export async function lineageOf(fs: FsCalls, dir: Buffer): Promise<string[]> {
  const lineage: string[] = [];
  let current = dir;
  for (;;) {
    const stats = await lstatOrUndefined(fs, current);
    const identity = stats === undefined ? undefined : identityOf(stats);
    if (identity !== undefined) lineage.push(identity);
    const parent = Buffer.from(dirname(current.toString("latin1")), "latin1");
    if (parent.equals(current)) return lineage;
    current = parent;
  }
}
