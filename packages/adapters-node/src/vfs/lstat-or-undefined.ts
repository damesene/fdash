import type { BigIntStats } from "node:fs";
import type { FsCalls } from "./fs-calls.ts";

/** `lstat` of `path`, or `undefined` when it cannot be read (missing, denied, ...). */
export async function lstatOrUndefined(fs: FsCalls, path: Buffer): Promise<BigIntStats | undefined> {
  try {
    return await fs.lstat(path);
  } catch {
    return undefined;
  }
}
