import { createCipheriv } from "node:crypto";
import { cp, mkdir, open, readdir, rm, statfs, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

/**
 * Test data for the scenarios, written straight into the roots' folders (untimed setup; the timed
 * parts go through the API only). File content looks random, so a compressing filesystem (ZFS, btrfs)
 * cannot make a copy cheaper than it is, and is the same in every run, so every core gets the same data.
 */
const PATTERN_BYTES = 8 * 1024 * 1024;

export function dataPattern(): Buffer {
  const cipher = createCipheriv("aes-128-ctr", Buffer.alloc(16), Buffer.alloc(16));
  return cipher.update(Buffer.alloc(PATTERN_BYTES));
}

async function inBatches(
  count: number,
  task: (index: number) => Promise<void>,
  parallel = 64,
): Promise<void> {
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < count) {
      const index = next;
      next += 1;
      await task(index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(parallel, count) }, worker));
}

/** A folder of `count` files named `file-<n>.txt`, each `bytes` long (0: empty), reused when complete. */
export async function writeFolder(dir: string, count: number, bytes: number, pattern: Buffer): Promise<void> {
  const existing = await readdir(dir).catch(() => [] as string[]);
  if (existing.length === count) return;
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  await inBatches(count, async (index) => {
    const offset = (index * 4099) % (pattern.length - bytes);
    await writeFile(join(dir, `file-${index}.txt`), pattern.subarray(offset, offset + bytes));
  });
}

/** One file of `bytes` bytes, written in pattern-sized pieces. */
export async function writeBigFile(path: string, bytes: number, pattern: Buffer): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const handle = await open(path, "w");
  try {
    let written = 0;
    while (written < bytes) {
      const piece = Math.min(pattern.length, bytes - written);
      await handle.write(pattern, 0, piece);
      written += piece;
    }
  } finally {
    await handle.close();
  }
}

export async function copyFolder(from: string, to: string): Promise<void> {
  await cp(from, to, { recursive: true });
}

export async function removePath(path: string): Promise<void> {
  await rm(path, { recursive: true, force: true });
}

/** Free bytes on the filesystem holding `dir`. */
export async function freeBytes(dir: string): Promise<number> {
  await mkdir(dir, { recursive: true });
  const stats = await statfs(dir);
  return stats.bavail * stats.bsize;
}

/** Fails unless `needed` bytes plus a 2 GiB margin are free under `dir`. */
export async function ensureFreeSpace(dir: string, needed: number): Promise<void> {
  const free = await freeBytes(dir);
  const margin = 2 * 1024 * 1024 * 1024;
  if (free < needed + margin) {
    const gib = (value: number) => (value / 1024 ** 3).toFixed(1);
    throw new Error(
      `the benchmark needs ${gib(needed)} GiB plus a 2 GiB margin under ${dir}; ${gib(free)} GiB free`,
    );
  }
}
