import type { Stats } from "node:fs";
import { lstat } from "node:fs/promises";

/** `lstat` of `path`, or `undefined` when it cannot be read (missing, denied, ...). */
export async function lstatOrUndefined(path: Buffer): Promise<Stats | undefined> {
  try {
    return await lstat(path);
  } catch {
    return undefined;
  }
}
