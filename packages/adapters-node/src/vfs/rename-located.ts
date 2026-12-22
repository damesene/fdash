import { readdir, rename, unlink } from "node:fs/promises";
import { type DomainError, domainError, err, ok, type Result, type VfsPath } from "@fdash-app/domain";
import { createError, fsError } from "./fs-error.ts";
import type { Location } from "./location.ts";
import { lstatOrUndefined } from "./lstat-or-undefined.ts";
import { temporarySibling } from "./os-path.ts";

/**
 * Renames one located item to another location (same root, or two roots on one device). A target
 * that exists fails unless `overwrite`, and a directory is never replaced; renaming an item onto
 * itself under another case is allowed. A move across devices answers `UNSUPPORTED`, so the job
 * runtime falls back to copy, verify, delete.
 */
export async function renameLocated(
  from: VfsPath,
  source: Location,
  to: VfsPath,
  target: Location,
  overwrite: boolean,
): Promise<Result<void, DomainError>> {
  const sourceStats = await lstatOrUndefined(source.full);
  if (sourceStats === undefined) return err(domainError("NOT_FOUND", "Not found", { path: from.toString() }));
  const existing = await lstatOrUndefined(target.full);
  const sameFile =
    existing !== undefined && existing.ino === sourceStats.ino && existing.dev === sourceStats.dev;
  if (sameFile && source.full.equals(target.full)) return ok();
  // The same file under the target name is either the source's own entry seen through a name that
  // differs in case (a case-insensitive volume) or a second hard link. A directory (which cannot
  // have hard links) or a file without other links is its own entry. Otherwise an entry with
  // exactly the target's name is a hard link, and without one the volume's own case rules decide
  // (R-B2): `a.txt` renamed to `b.txt` next to a hard link `B.txt` reaches `B.txt`. No case folding
  // of ours could match every volume, so the volume is asked: the source moves to a temporary name,
  // and a target that still exists is a hard link.
  let sameItem = false;
  if (sameFile) {
    if (sourceStats.isDirectory() || sourceStats.nlink <= 1) {
      sameItem = true;
    } else {
      const exact = await hasExactEntry(target.dir, target.name);
      if (!exact.ok) return err(fsError(exact.error, to.toString()));
      if (!exact.value) {
        try {
          if (await renameIfOwnEntry(source, target)) return ok();
        } catch (error) {
          return err(createError(error, to.toString()));
        }
      }
    }
  }
  if (existing !== undefined && !sameItem && (!overwrite || existing.isDirectory())) {
    return err(domainError("ALREADY_EXISTS", "Already exists", { path: to.toString() }));
  }
  try {
    if (sameFile && !sameItem) {
      // Two hard links of one file: rename(2) would do nothing and keep both names. Replacing the
      // target with the source leaves the file under the target name only.
      await unlink(source.full);
    } else if (sameItem) {
      // A case-only rename on a case-insensitive volume: rename(2) treats both names as one file
      // and does nothing, so the item goes through a temporary name.
      const temporary = temporarySibling(source.dir);
      await rename(source.full, temporary);
      try {
        await rename(temporary, target.full);
      } catch (error) {
        await rename(temporary, source.full).catch(() => undefined);
        throw error;
      }
    } else {
      await rename(source.full, target.full);
    }
  } catch (error) {
    if ((error as { code?: unknown }).code === "EXDEV") {
      return err(
        domainError("UNSUPPORTED", "Source and target are on different devices", {
          from: from.toString(),
          to: to.toString(),
          reason: "crossDevice",
        }),
      );
    }
    return err(createError(error, to.toString()));
  }
  return ok();
}

/**
 * Whether `dir` lists an entry named exactly `name` (bytes compared, no case folding). A listing
 * that fails is an error, never a guess: a wrong answer would rename a hard link through a
 * temporary name and leave the source there.
 */
async function hasExactEntry(dir: Buffer, name: Buffer): Promise<Result<boolean, unknown>> {
  try {
    return ok((await readdir(dir, { encoding: "buffer" })).some((entry) => entry.equals(name)));
  } catch (error) {
    return err(error);
  }
}

/**
 * For a target that reaches the source's file without an entry of exactly its name: moves the
 * source to a temporary name and looks at the target again. Gone, it was the source's own entry
 * seen under another case, and the item is renamed to the target (true). Still there, it is
 * another hard link, and the source gets its name back (false). Throws on a failed rename.
 */
async function renameIfOwnEntry(source: Location, target: Location): Promise<boolean> {
  const temporary = temporarySibling(source.dir);
  await rename(source.full, temporary);
  try {
    if ((await lstatOrUndefined(target.full)) !== undefined) {
      await rename(temporary, source.full);
      return false;
    }
    await rename(temporary, target.full);
    return true;
  } catch (error) {
    await rename(temporary, source.full).catch(() => undefined);
    throw error;
  }
}
