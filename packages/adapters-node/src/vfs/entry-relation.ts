import type { BigIntStats } from "node:fs";
import { readdir } from "node:fs/promises";
import { err, ok, type Result } from "@fdash-app/domain";
import { identityOf, lstatExact } from "./item-identity.ts";
import type { Location } from "./location.ts";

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
  source: LocatedItem,
  target: LocatedItem,
): Promise<Result<EntryRelation, unknown>> {
  const identity = identityOf(source.stats);
  if (identity === undefined || identityOf(target.stats) === undefined) return relateByPath(source, target);
  if (identity !== identityOf(target.stats)) return ok("other");
  const oneFolder = await isOneFolder(source.at.dir, target.at.dir);
  if (oneFolder && source.at.name.equals(target.at.name)) return ok("sameEntry");
  // A directory cannot have hard links, so it and a file with one link have a single entry.
  if (source.stats.isDirectory() || source.stats.nlink <= 1n) {
    return ok(oneFolder ? "ownUnderOtherCase" : "sameEntry");
  }
  if (!oneFolder) return ok("hardLink");
  const exact = await hasExactEntry(target.at);
  if (!exact.ok) return exact;
  return ok(exact.value ? "hardLink" : "unclear");
}

/** Without inodes only the paths can tell; the names count as one when just their case differs. */
async function relateByPath(
  source: LocatedItem,
  target: LocatedItem,
): Promise<Result<EntryRelation, unknown>> {
  if (source.at.full.equals(target.at.full)) return ok("sameEntry");
  if (!source.at.dir.equals(target.at.dir) || !equalButForCase(source.at.name, target.at.name)) {
    return ok("other");
  }
  const exact = await hasExactEntry(target.at);
  if (!exact.ok) return exact;
  return ok(exact.value ? "other" : "ownUnderOtherCase");
}

async function isOneFolder(a: Buffer, b: Buffer): Promise<boolean> {
  if (a.equals(b)) return true;
  const [first, second] = await Promise.all([lstatExact(a), lstatExact(b)]);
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
async function hasExactEntry(target: Location): Promise<Result<boolean, unknown>> {
  try {
    const names = await readdir(target.dir, { encoding: "buffer" });
    return ok(names.some((name) => name.equals(target.name)));
  } catch (error) {
    return err(error);
  }
}
