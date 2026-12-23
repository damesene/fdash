import { readdir, readFile } from "node:fs/promises";
import type { RootRegistry } from "@fdash-app/application";
import { isPartialFileFor, type Job, type JobId, type VfsPath } from "@fdash-app/domain";

/** Entries looked at per job while searching for partial files; a bound for huge target trees. */
const MAX_VISITED = 100_000;

/** A directory to search for partial files: only its own entries, or its whole tree (`deep`). */
export interface PartialFilePlace {
  readonly dir: VfsPath;
  readonly deep: boolean;
}

/**
 * Where an interrupted job may have left `.fdash-partial-<jobId>-*` files (brief 7.4): next to each
 * target and anywhere below a copied or moved folder. Paths inside mounts are left out.
 */
export function partialFilePlaces(job: Job): PartialFilePlace[] {
  const places: PartialFilePlace[] = [];
  for (const operation of job.plan?.operations ?? []) {
    const target =
      operation.type === "copy" || operation.type === "move"
        ? operation.to
        : operation.type === "writeFile"
          ? operation.path
          : undefined;
    if (target === undefined || target.mount !== undefined) continue;
    const parent = target.parent();
    if (parent !== undefined) places.push({ dir: parent, deep: false });
    if (operation.type !== "writeFile") places.push({ dir: target, deep: true });
  }
  return places;
}

/**
 * Removes the partial files of job `jobId` found in `places`; only names of this job are removed and
 * links are never followed. Runs in a cleanup worker, never in the server (P-8). Returns how many
 * were removed.
 */
export async function removePartialFiles(
  roots: RootRegistry,
  jobId: JobId,
  places: readonly PartialFilePlace[],
): Promise<number> {
  let removed = 0;
  let visited = 0;
  const visit = async (dir: VfsPath, deep: boolean): Promise<void> => {
    if (dir.mount !== undefined) return;
    const provider = roots.provider(dir.rootId);
    if (!provider.ok) return;
    const listing = await provider.value.list(dir);
    if (!listing.ok) return;
    for (const entry of listing.value.entries) {
      visited += 1;
      if (visited > MAX_VISITED) return;
      if (entry.kind === "file" && isPartialFileFor(entry.path, jobId)) {
        const result = await provider.value.remove(entry.path, { recursive: false });
        if (result.ok) removed += 1;
      } else if (deep && entry.kind === "directory") {
        await visit(entry.path, true);
      }
    }
  };
  for (const place of places) await visit(place.dir, place.deep);
  return removed;
}

/**
 * Processes whose command line is a worker of one of `jobIds` (Linux, through `/proc/<pid>/cmdline`;
 * elsewhere none). A worker is recognised by its entry path and its job marker together, never by
 * PID alone, so an unrelated process that reused a PID is never killed.
 */
export async function findWorkerOrphans(
  workerEntry: string,
  jobArg: string,
  jobIds: ReadonlySet<string>,
  platform: NodeJS.Platform = process.platform,
): Promise<number[]> {
  if (platform !== "linux") return [];
  let names: string[];
  try {
    names = await readdir("/proc");
  } catch {
    return [];
  }
  const found: number[] = [];
  for (const name of names) {
    if (!/^[0-9]+$/.test(name) || Number(name) === process.pid) continue;
    let cmdline: string;
    try {
      cmdline = await readFile(`/proc/${name}/cmdline`, "utf8");
    } catch {
      continue;
    }
    const args = cmdline.split("\0");
    const marker = args.find((arg) => arg.startsWith(jobArg));
    if (args.includes(workerEntry) && marker !== undefined && jobIds.has(marker.slice(jobArg.length))) {
      found.push(Number(name));
    }
  }
  return found;
}

/**
 * Kills a worker's whole process group (it was started as a group leader). Windows has no process
 * groups (a negative pid names no process there), so the worker alone is ended; its plugin
 * sandboxes end when their link to it disconnects.
 */
export function killProcessGroup(
  pid: number,
  platform: NodeJS.Platform = process.platform,
  kill: (pid: number, signal: NodeJS.Signals) => void = (target, signal) => process.kill(target, signal),
): void {
  try {
    kill(platform === "win32" ? pid : -pid, "SIGKILL");
  } catch {
    // Already gone.
  }
}
