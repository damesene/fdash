import { lstat, opendir } from "node:fs/promises";
import type { CancellationSignal, Clock } from "@fdash-app/application";
import { type Entry, entryNameToBytes } from "@fdash-app/domain";
import { joinOs } from "./os-path.ts";

/** Folders counted at the same time; few, so counting never crowds out the listing itself. */
const CHILD_COUNT_CONCURRENCY = 8;
/** Time one listing may spend on counting before the remaining counts are left out. */
const CHILD_COUNT_BUDGET_MS = 1500;
/** Above this many folders in one listing nothing is counted, so huge folders stay fast. */
const CHILD_COUNT_MAX_DIRECTORIES = 2000;
/** Entries read between two looks at the clock while one folder is counted. */
const CLOCK_CHECK_INTERVAL = 1024;

export interface ChildCountLimits {
  readonly concurrency: number;
  readonly budgetMs: number;
  readonly maxDirectories: number;
}

export const DEFAULT_CHILD_COUNT_LIMITS: ChildCountLimits = {
  concurrency: CHILD_COUNT_CONCURRENCY,
  budgetMs: CHILD_COUNT_BUDGET_MS,
  maxDirectories: CHILD_COUNT_MAX_DIRECTORIES,
};

export interface ChildCountOptions {
  readonly clock: Clock;
  readonly limits: ChildCountLimits;
  readonly signal?: CancellationSignal | undefined;
}

/**
 * `entries` of the folder at `realDir` with `childCount` on the folders that could be counted in
 * time (best effort, {@link countDirectChildren}).
 */
export async function withChildCounts(
  entries: readonly Entry[],
  realDir: Buffer,
  options: ChildCountOptions,
): Promise<Entry[]> {
  const dirs = entries.filter((entry) => entry.kind === "directory");
  const counts = await countDirectChildren(
    dirs.map((entry) => joinOs(realDir, Buffer.from(entryNameToBytes(entry.name)))),
    options,
  );
  const byEntry = new Map<Entry, number>();
  dirs.forEach((entry, index) => {
    const count = counts[index];
    if (count !== undefined) byEntry.set(entry, count);
  });
  return entries.map((entry) => {
    const childCount = byEntry.get(entry);
    return childCount === undefined ? entry : { ...entry, childCount };
  });
}

/**
 * The number of direct children (hidden ones included) of each folder in `dirs` (OS paths), at the
 * same index; `undefined` where it is unknown. Best effort, never fails: a folder that cannot be
 * read, vanished or is no longer a directory, a count still running when the time budget is spent
 * and every folder of a listing with more than `maxDirectories` folders stay `undefined`.
 *
 * Symlinks are never followed: a folder must be a directory under `lstat` before and after it is
 * read, with the same identity, or its count is dropped.
 */
export async function countDirectChildren(
  dirs: readonly Buffer[],
  options: ChildCountOptions,
): Promise<(number | undefined)[]> {
  const counts: (number | undefined)[] = dirs.map(() => undefined);
  const { clock, limits, signal } = options;
  if (dirs.length === 0 || dirs.length > limits.maxDirectories) return counts;
  const deadline = clock.now() + limits.budgetMs;
  const inTime = (): boolean => signal?.aborted !== true && clock.now() < deadline;
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < dirs.length && inTime()) {
      const index = next;
      next += 1;
      const dir = dirs[index];
      if (dir !== undefined) counts[index] = await countOne(dir, inTime);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limits.concurrency, dirs.length) }, worker));
  return counts;
}

async function countOne(dir: Buffer, inTime: () => boolean): Promise<number | undefined> {
  try {
    const before = await lstat(dir, { bigint: true });
    if (!before.isDirectory()) return undefined;
    let count = 0;
    const handle = await opendir(dir);
    try {
      for (let entry = await handle.read(); entry !== null; entry = await handle.read()) {
        count += 1;
        if (count % CLOCK_CHECK_INTERVAL === 0 && !inTime()) return undefined;
      }
    } finally {
      await handle.close();
    }
    const after = await lstat(dir, { bigint: true });
    return after.isDirectory() && after.ino === before.ino && after.dev === before.dev ? count : undefined;
  } catch {
    return undefined; // Permission denied, vanished or swapped: the count is simply unknown.
  }
}
