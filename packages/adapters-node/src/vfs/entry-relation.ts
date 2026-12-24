import type { BigIntStats } from "node:fs";
import { err, ok, type Result } from "@fdash-app/domain";
import type { FsCalls } from "./fs-calls.ts";
import { identityOf } from "./item-identity.ts";
import type { Location } from "./location.ts";
import { lstatOrUndefined } from "./lstat-or-undefined.ts";

/** An existing item: where it was found and its `lstat`. */
export interface LocatedItem {
  readonly at: Location;
  readonly stats: BigIntStats;
}

/**
 * How two existing items relate:
 * - `other`: different items;
 * - `sameEntry`: one directory entry, also when two mounts, links or roots lead to it;
 * - `ownUnderOtherCase`: one entry, reached under another case of its name;
 * - `hardLink`: two entries of one file;
 * - `unclear`: one file in one folder with several links, and no entry named exactly like the
 *   target: only the volume knows whether the target is the source under another case.
 */
export type EntryRelation = "other" | "sameEntry" | "ownUnderOtherCase" | "hardLink" | "unclear";

/**
 * Compares the items by device and inode, never by path alone: overlapping roots and bind mounts
 * give one entry several paths. A failure is the error of reading the folder, never a guess.
 */
export async function relateEntries(
  fs: FsCalls,
  source: LocatedItem,
  target: LocatedItem,
): Promise<Result<EntryRelation, unknown>> {
  const identity = identityOf(source.stats);
  if (identity === undefined || identityOf(target.stats) === undefined)
    return relateByPath(fs, source, target);
  if (identity !== identityOf(target.stats)) return ok("other");
  const oneFolder = await isOneFolder(fs, source.at.dir, target.at.dir);
  if (oneFolder && source.at.name.equals(target.at.name)) return ok("sameEntry");
  // A directory cannot have hard links, so it and a file with one link have a single entry.
  if (source.stats.isDirectory() || source.stats.nlink <= 1n) {
    return ok(oneFolder ? "ownUnderOtherCase" : "sameEntry");
  }
  if (!oneFolder) return ok("hardLink");
  const exact = await hasExactEntry(fs, target.at);
  if (!exact.ok) return exact;
  return ok(exact.value ? "hardLink" : "unclear");
}

/** Without inodes only the paths can tell; the names count as one when just their case differs. */
async function relateByPath(
  fs: FsCalls,
  source: LocatedItem,
  target: LocatedItem,
): Promise<Result<EntryRelation, unknown>> {
  if (source.at.full.equals(target.at.full)) return ok("sameEntry");
  if (!source.at.dir.equals(target.at.dir) || !equalButForCase(source.at.name, target.at.name)) {
    return ok("other");
  }
  const exact = await hasExactEntry(fs, target.at);
  if (!exact.ok) return exact;
  return ok(exact.value ? "other" : "ownUnderOtherCase");
}

async function isOneFolder(fs: FsCalls, a: Buffer, b: Buffer): Promise<boolean> {
  if (a.equals(b)) return true;
  const [first, second] = await Promise.all([lstatOrUndefined(fs, a), lstatOrUndefined(fs, b)]);
  const identity = first === undefined ? undefined : identityOf(first);
  return identity !== undefined && second !== undefined && identity === identityOf(second);
}

/** Whether two names differ at most in the case of their letters. */
export function equalButForCase(a: Buffer, b: Buffer): boolean {
  return a.equals(b) || a.toString("utf8").toLowerCase() === b.toString("utf8").toLowerCase();
}

/**
 * Whether the folder lists an entry named exactly like the target (bytes compared, no case
 * folding). A listing that fails is an error: a wrong answer would rename a hard link through a
 * temporary name and leave the source there.
 */
async function hasExactEntry(fs: FsCalls, target: Location): Promise<Result<boolean, unknown>> {
  try {
    const names = await fs.readdir(target.dir);
    return ok(names.some((name) => name.equals(target.name)));
  } catch (error) {
    return err(error);
  }
}
