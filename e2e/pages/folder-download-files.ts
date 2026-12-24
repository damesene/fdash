import { randomBytes } from "node:crypto";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { crc32, inflateRawSync } from "node:zlib";
import type { Download } from "@playwright/test";
import { WORK_ROOT } from "../fixtures/work-root.ts";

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

/**
 * The files of a downloaded zip archive by entry name, as text; folders end with `/` and map to
 * "". Fails unless the archive is valid: its end record and central directory are found, every
 * entry's local header matches, its data inflates (stored or deflated) and its CRC-32 is right.
 */
export async function zipEntries(download: Download): Promise<Record<string, string>> {
  return zipFileEntries(await download.path());
}

/** The same for a zip archive on the disk. */
export function zipFileEntries(path: string): Record<string, string> {
  const zip = readFileSync(path);
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0) throw new Error("No end of central directory record");
  const count = zip.readUInt16LE(end + 10);
  let at = zip.readUInt32LE(end + 16);
  const entries: Record<string, string> = {};
  for (let index = 0; index < count; index += 1) {
    if (zip.readUInt32LE(at) !== 0x02014b50) throw new Error(`Bad central header ${index}`);
    const method = zip.readUInt16LE(at + 10);
    const crc = zip.readUInt32LE(at + 16);
    const compressed = zip.readUInt32LE(at + 20);
    const nameLength = zip.readUInt16LE(at + 28);
    const extraLength = zip.readUInt16LE(at + 30);
    const commentLength = zip.readUInt16LE(at + 32);
    const local = zip.readUInt32LE(at + 42);
    const name = zip.toString("utf8", at + 46, at + 46 + nameLength);
    if (zip.readUInt32LE(local) !== 0x04034b50) throw new Error(`Bad local header of ${name}`);
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const raw = zip.subarray(start, start + compressed);
    const data = method === 8 ? inflateRawSync(raw) : raw;
    if (crc32(data) >>> 0 !== crc) throw new Error(`CRC mismatch in ${name}`);
    entries[name] = data.toString("utf8");
    at += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}
