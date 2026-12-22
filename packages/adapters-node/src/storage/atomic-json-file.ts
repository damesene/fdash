import { mkdir, open, readFile, rename, rm } from "node:fs/promises";
import { basename, dirname, join } from "node:path";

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
    await rename(temp, path);
  } catch (error) {
    await rm(temp, { force: true });
    throw error;
  }
  const directory = await open(folder, "r");
  try {
    await directory.sync();
  } catch {
    // Some filesystems (and Windows) cannot flush a folder; the rename is still atomic there.
  } finally {
    await directory.close();
  }
}
