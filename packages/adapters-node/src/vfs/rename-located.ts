import { type DomainError, domainError, err, ok, type Result, type VfsPath } from "@fdash-app/domain";
import { type EntryRelation, relateEntries } from "./entry-relation.ts";
import type { FsCalls } from "./fs-calls.ts";
import { createError, errorCode, fsError } from "./fs-error.ts";
import type { Location } from "./location.ts";
import { lstatOrUndefined } from "./lstat-or-undefined.ts";
import { joinOs, temporarySibling } from "./os-path.ts";

/**
 * Renames one located item to another location (same root, or two roots on one device). A target
 * that exists fails unless `overwrite`, and a directory is never replaced. An item renamed onto its
 * own entry, whatever paths name it, stays as it is; under another case it is renamed. A move
 * across devices or mounts answers `UNSUPPORTED`, so the job runtime falls back to copy, verify,
 * delete.
 */
export async function renameLocated(
  fs: FsCalls,
  from: VfsPath,
  source: Location,
  to: VfsPath,
  target: Location,
  overwrite: boolean,
): Promise<Result<void, DomainError>> {
  const stats = await lstatOrUndefined(fs, source.full);
  if (stats === undefined) return err(domainError("NOT_FOUND", "Not found", { path: from.toString() }));
  const existing = await lstatOrUndefined(fs, target.full);
  let relation: EntryRelation = "other";
  if (existing !== undefined) {
    const related = await relateEntries(fs, { at: source, stats }, { at: target, stats: existing });
    if (!related.ok) return err(fsError(related.error, to.toString()));
    relation = related.value;
  }
  if (relation === "sameEntry") return ok();
  try {
    if (relation === "unclear" && (await renameIfOwnEntry(fs, source, target))) return ok();
    if (relation === "ownUnderOtherCase") {
      await renameOwnEntry(fs, source, target);
      return ok();
    }
    if (existing !== undefined && (!overwrite || existing.isDirectory())) {
      return err(domainError("ALREADY_EXISTS", "Already exists", { path: to.toString() }));
    }
    if (relation === "unclear") {
      // Another link of the file in the same folder, under another case: it keeps its own name.
      await fs.unlink(source.full);
      return ok();
    }
    await fs.rename(source.full, target.full);
    if (relation === "hardLink") await removeLeftName(fs, source.full);
  } catch (error) {
    return err(renameError(error, from, to, stats.isDirectory()));
  }
  return ok();
}

function renameError(error: unknown, from: VfsPath, to: VfsPath, directory: boolean): DomainError {
  const code = errorCode(error);
  const paths = { from: from.toString(), to: to.toString() };
  if (code === "EXDEV") {
    return domainError("UNSUPPORTED", "Source and target are on different devices", {
      ...paths,
      reason: "crossDevice",
    });
  }
  // For a directory rename(2) uses EINVAL for a target inside the source.
  if (code === "EINVAL" && directory) {
    return domainError("CYCLE", "Cannot move a directory into itself", paths);
  }
  return createError(error, to.toString());
}

/**
 * rename(2) of one hard link onto another of the same file succeeds and keeps both names; the file
 * then has to lose its old one. It ran first, because it proves that both names are entries the
 * kernel can rename between (it refuses across mounts). Windows removes the old name itself.
 */
async function removeLeftName(fs: FsCalls, source: Buffer): Promise<void> {
  try {
    await fs.unlink(source);
  } catch (error) {
    if (errorCode(error) !== "ENOENT") throw error;
  }
}

/** The target's name in the source's own folder: the same place, and never behind another mount. */
function besideSource(source: Location, target: Location): Buffer {
  return joinOs(source.dir, target.name);
}

/**
 * A case-only rename on a case-insensitive volume: rename(2) treats both names as one file and does
 * nothing, so the item goes through a temporary name.
 */
async function renameOwnEntry(fs: FsCalls, source: Location, target: Location): Promise<void> {
  const temporary = temporarySibling(source.dir);
  await fs.rename(source.full, temporary);
  try {
    await fs.rename(temporary, besideSource(source, target));
  } catch (error) {
    await fs.rename(temporary, source.full).catch(() => undefined);
    throw error;
  }
}

/**
 * For a target that reaches the source's file without an entry of exactly its name (R-B2):
 * `a.txt` renamed to `b.txt` next to a hard link `B.txt` reaches `B.txt`. No case folding of ours
 * could match every volume, so the volume is asked: the source moves to a temporary name and the
 * target is looked at again. Gone, it was the source's own entry seen under another case, and the
 * item is renamed to the target (true). Still there, it is another hard link, and the source gets
 * its name back (false). Throws on a failed rename.
 */
async function renameIfOwnEntry(fs: FsCalls, source: Location, target: Location): Promise<boolean> {
  const temporary = temporarySibling(source.dir);
  const own = besideSource(source, target);
  await fs.rename(source.full, temporary);
  try {
    if ((await lstatOrUndefined(fs, own)) !== undefined) {
      await fs.rename(temporary, source.full);
      return false;
    }
    await fs.rename(temporary, own);
    return true;
  } catch (error) {
    await fs.rename(temporary, source.full).catch(() => undefined);
    throw error;
  }
}
