import { unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { NameRules } from "@fdash-app/domain";

/** Rules a root's names follow before probing: what the server's platform usually means (G45). */
export function defaultNameRules(platform: NodeJS.Platform): NameRules {
  if (platform === "win32") return { charset: "windows", requiresUtf8: true, maxLength: 255 };
  // APFS and HFS+ store Unicode names only; Linux file systems take any bytes but `/` and NUL.
  return { charset: "posix", requiresUtf8: platform === "darwin", maxLength: 255 };
}

/** Name rules found by trying names in a probe folder; anything missing keeps the default. */
export type ProbedNameRules = Partial<NameRules>;

/**
 * Tries the names a Windows-like file system refuses inside `dir` (a probe folder of a writable
 * root): a Linux server often serves an SMB or NTFS volume (CIFS, ntfs3), which refuses `<` and
 * `?` and names that are not UTF-8. A name the root takes is not kept; the caller removes `dir`.
 */
export async function probeNameRules(dir: string): Promise<ProbedNameRules> {
  const result: { -readonly [K in keyof ProbedNameRules]: ProbedNameRules[K] } = {};
  if (!(await creates(join(dir, "probe-<?")))) result.charset = "windows";
  const notUtf8 = Buffer.concat([Buffer.from(join(dir, "probe-")), Buffer.from([0xff])]);
  if (!(await creates(notUtf8))) result.requiresUtf8 = true;
  return result;
}

/**
 * Whether the file system takes a file at `path`; the file is removed again at once, by the same
 * bytes, so a name that is not UTF-8 never reaches the caller's recursive removal of `dir` (which
 * lists names as text and could leave such a file, and so the folder, behind).
 */
async function creates(path: string | Buffer): Promise<boolean> {
  try {
    await writeFile(path, "");
  } catch {
    return false;
  }
  await unlink(path).catch(() => undefined);
  return true;
}
