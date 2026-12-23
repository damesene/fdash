import { mkdir, open, readFile, rm } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { renameWithRetry } from "../system/rename-with-retry.ts";

/** The result of reading a JSON state file. */
export type JsonFileRead =
  | { readonly status: "missing" }
  | { readonly status: "read"; readonly value: unknown }
  | { readonly status: "invalid"; readonly message: string };

/**
 * Reads and parses a JSON file; a missing file is not an error. The message of an invalid file
 * names the file and, where the parser knows it, the position, never the parser's text: V8 quotes
 * the text around the error, which can be part of a stored secret, and the message reaches the
 * API as an error's `details.reason` (M5-28).
 */
export async function readJsonFile(path: string): Promise<JsonFileRead> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { status: "missing" };
    throw error;
  }
  try {
    return { status: "read", value: JSON.parse(text) as unknown };
  } catch (error) {
    return { status: "invalid", message: `${basename(path)} is not valid JSON${positionOf(error)}` };
  }
}

/** ` at position N` when the parser's message names one (V8 does for some errors), else nothing. */
function positionOf(error: unknown): string {
  const position = /\bat position (\d+)/.exec(String(error))?.[1];
  return position === undefined ? "" : ` at position ${position}`;
}

/**
 * Writes a JSON file so that readers and a crash see the old or the new content, never a mix: the
 * data goes to a temporary file in the same folder, is flushed to disk, renamed over the target,
 * and the folder is flushed so the rename survives a power loss. Only the server process writes
 * state files (principle 5), so no lock between processes is needed.
 */
export async function writeJsonFileAtomic(path: string, value: unknown, tempSuffix: string): Promise<void> {
  const folder = dirname(path);
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const temp = join(folder, `.${basename(path)}.${tempSuffix}.tmp`);
  try {
    const handle = await open(temp, "wx", 0o600);
    try {
      await handle.writeFile(`${JSON.stringify(value, null, 2)}\n`, "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    // Over a file another process reads, Windows refuses the rename for a moment (W5).
    await renameWithRetry(temp, path);
  } catch (error) {
    await rm(temp, { force: true });
    throw error;
  }
  await syncFolder(folder);
}

/**
 * Flushes a folder so a rename in it survives a power loss. Some filesystems, and Windows, cannot
 * open or flush a folder (EISDIR, EPERM); the rename is still atomic there, so that is no error
 * (W4: the open used to sit outside the guard and turned a completed write into a failure).
 */
async function syncFolder(folder: string): Promise<void> {
  let directory: Awaited<ReturnType<typeof open>>;
  try {
    directory = await open(folder, "r");
  } catch {
    return;
  }
  try {
    await directory.sync();
  } catch {
    // See above.
  } finally {
    await directory.close();
  }
}
