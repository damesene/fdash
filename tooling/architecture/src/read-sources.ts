import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("../../../", import.meta.url));

/** Files read at once: enough to use all threads Node reads with, far below the limit of open files. */
const AT_ONCE = 16;

export interface SourceFile {
  /** Relative to the repository root. */
  readonly file: string;
  readonly source: string;
}

/**
 * Reads many files of the repository, in the order of `files`. Scans use it instead of reading one
 * file after another: on Windows the first read of a file waits about 6 ms (most likely for the virus scanner),
 * which is over 10 s for the whole repository.
 */
export async function readSources(files: readonly string[]): Promise<SourceFile[]> {
  const sources: SourceFile[] = [];
  const left = files.entries();
  const readOn = async (): Promise<void> => {
    for (const [index, file] of left)
      sources[index] = { file, source: await readFile(join(repo, file), "utf8") };
  };
  await Promise.all(Array.from({ length: AT_ONCE }, readOn));
  return sources;
}
