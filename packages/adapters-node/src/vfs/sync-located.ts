import { type DomainError, err, ok, type Result, type VfsPath } from "@fdash-app/domain";
import type { FsCalls } from "./fs-calls.ts";
import { errorCode, fsError } from "./fs-error.ts";
import type { Location } from "./location.ts";
import { lstatOrUndefined } from "./lstat-or-undefined.ts";

/**
 * The answers of a filesystem that has no sync request, and of an item that may not be opened again
 * (its preserved mode forbids it). Neither says that data was lost.
 */
const CANNOT_ASK = new Set(["EINVAL", "ENOTSUP", "EOPNOTSUPP", "ENOSYS", "EACCES", "EPERM"]);

/** Windows flushes only a handle opened for writing, and it cannot open a folder at all. */
const WINDOWS = process.platform === "win32";

/**
 * Waits until the content of the located files and the entries of all items are on disk. The files
 * are flushed at the same time, so a journaling filesystem can write them with few commits, and
 * every folder once after them.
 */
export async function syncLocated(
  fs: FsCalls,
  items: readonly { readonly path: VfsPath; readonly at: Location }[],
): Promise<Result<void, DomainError>> {
  const flushed = await Promise.all(
    items.map(async ({ path, at }) => {
      const stats = await lstatOrUndefined(fs, at.full);
      return stats?.isFile() === true ? flush(fs, at.full, path, WINDOWS ? "r+" : "r") : ok();
    }),
  );
  const failed = flushed.find((result) => !result.ok);
  if (failed !== undefined) return failed;
  if (WINDOWS) return ok();
  const folders = new Map(items.map(({ path, at }) => [at.dir.toString("latin1"), { path, dir: at.dir }]));
  for (const { path, dir } of folders.values()) {
    const synced = await flush(fs, dir, path, "r");
    if (!synced.ok) return synced;
  }
  return ok();
}

async function flush(
  fs: FsCalls,
  osPath: Buffer,
  path: VfsPath,
  flags: "r" | "r+",
): Promise<Result<void, DomainError>> {
  try {
    const handle = await fs.open(osPath, flags);
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
    return ok();
  } catch (error) {
    return CANNOT_ASK.has(errorCode(error)) ? ok() : err(fsError(error, path.toString()));
  }
}
