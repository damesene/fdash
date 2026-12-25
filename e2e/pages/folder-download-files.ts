import { randomBytes } from "node:crypto";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Download } from "@playwright/test";
import { WORK_ROOT } from "../fixtures/work-root.ts";
import { zipFileEntries } from "./zip-files.ts";

/**
 * What the folder download specs need besides the page (the folder download module, ADR-0033):
 * folders to download and the downloaded zip read back entry by entry with every CRC checked.
 */

/** Writes files into the work root: each key a path below it (`photos/sub/b.txt`), each value the text. */
export function writeWorkFiles(files: Readonly<Record<string, string>>): void {
  for (const [path, text] of Object.entries(files)) {
    const target = join(WORK_ROOT, ...path.split("/"));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, text);
  }
}

/**
 * Writes `path` in the work root with `mib` MiB of random bytes: deflate cannot shrink them, so
 * packing them takes long enough to cancel the download meanwhile.
 */
export function writeRandomFile(path: string, mib: number): void {
  const target = join(WORK_ROOT, ...path.split("/"));
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, "");
  // One random MiB at a time, so the spec never holds the whole file in memory.
  for (let index = 0; index < mib; index += 1) appendFileSync(target, randomBytes(1024 * 1024));
}

/** The files of a downloaded zip archive, as `zipFileEntries` reads them. */
export async function zipEntries(download: Download): Promise<Record<string, string>> {
  return zipFileEntries(await download.path());
}
