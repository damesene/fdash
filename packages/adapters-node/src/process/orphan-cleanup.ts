import { listAllEntries, type RootRegistry } from "@fdash-app/application";
import {
  type DomainError,
  isPartialFileFor,
  type Job,
  type JobId,
  numberedName,
  type Operation,
  operationTargets,
  safeName,
  type VfsPath,
} from "@fdash-app/domain";
import { processCommandLines } from "./process-command-lines.ts";

/** Entries looked at per job while searching for partial files; a bound for huge target trees. */
const MAX_VISITED = 100_000;

const WRITES_PARTIALS: ReadonlySet<Operation["type"]> = new Set([
  "copy",
  "move",
  "writeFile",
  "pluginOperation",
]);

/** A directory to search for partial files: only its own entries, or its whole tree (`deep`). */
export interface PartialFilePlace {
  readonly dir: VfsPath;
  readonly deep: boolean;
}

/**
 * Where an interrupted job may have left `.fdash-partial-<jobId>-*` files (brief 7.4): next to each
 * target, anywhere below a copied or moved folder, and where a plugin operation writes its outputs.
 * Paths inside mounts are left out.
 */
export function partialFilePlaces(job: Job): PartialFilePlace[] {
  const places: PartialFilePlace[] = [];
  // Thousands of files usually go into one folder: it is searched once, not once per file.
  const parents = new Set<string>();
  for (const operation of job.plan?.operations ?? []) {
    if (!WRITES_PARTIALS.has(operation.type)) continue;
    for (const target of operationTargets(operation)) {
      if (target.mount !== undefined) continue;
      const parent = target.parent();
      if (parent !== undefined && !parents.has(parent.toString())) {
        parents.add(parent.toString());
        places.push({ dir: parent, deep: false });
      }
      if (operation.type !== "writeFile") places.push({ dir: target, deep: true });
    }
  }
  return places;
}

/**
 * Removes the partial files of job `jobId` found in `places`; only names of this job are removed and
 * links are never followed. Runs in a cleanup worker, never in the server (P-8). Returns how many
 * were removed, and `complete: false` when a folder could not be read, a file not removed, or
 * more than `maxVisited` entries were there.
 */
export async function removePartialFiles(
  roots: RootRegistry,
  jobId: JobId,
  places: readonly PartialFilePlace[],
  maxVisited = MAX_VISITED,
): Promise<{ readonly removed: number; readonly complete: boolean }> {
  let removed = 0;
  let complete = true;
  const failed = (error: DomainError) => {
    if (!isGone(error)) complete = false;
  };
  let visited = 0;
  const visit = async (dir: VfsPath, deep: boolean): Promise<void> => {
    if (dir.mount !== undefined) return;
    const provider = roots.provider(dir.rootId);
    if (!provider.ok) {
      complete = false;
      return;
    }
    const listing = await listAllEntries(provider.value, dir, { childCounts: false });
    if (!listing.ok) {
      failed(listing.error);
      return;
    }
    for (const entry of listing.value) {
      visited += 1;
      if (visited > maxVisited) {
        complete = false;
        return;
      }
      // A copied link is made under a partial name too; removing it never touches what it points to.
      if (entry.kind !== "directory" && isPartialFileFor(entry.path, jobId)) {
        const result = await provider.value.remove(entry.path, { recursive: false });
        if (result.ok) removed += 1;
        else failed(result.error);
      } else if (deep && entry.kind === "directory") {
        await visit(entry.path, true);
      }
    }
  };
  for (const { dir, deep } of places) {
    if (!deep) await visit(dir, false);
    else for await (const given of givenNames(roots, dir)) await visit(given, true);
  }
  return { removed, complete };
}

/**
 * Removes partial files of job `jobId` by their exact paths, without listing their folders. A path
 * that holds anything else (another name, a folder) is left alone and has nothing to remove. Runs in
 * a cleanup worker; answers like {@link removePartialFiles}.
 */
export async function removeExactPartialFiles(
  roots: RootRegistry,
  jobId: JobId,
  files: readonly VfsPath[],
): Promise<{ readonly removed: number; readonly complete: boolean }> {
  let removed = 0;
  let complete = true;
  for (const file of files) {
    if (file.mount !== undefined || !isPartialFileFor(file, jobId)) continue;
    const provider = roots.provider(file.rootId);
    if (!provider.ok) {
      complete = false;
      continue;
    }
    const entry = await provider.value.stat(file);
    if (entry.ok && entry.value.kind === "directory") continue;
    const result = entry.ok ? await provider.value.remove(file, { recursive: false }) : entry;
    if (result.ok) removed += 1;
    else if (!isGone(result.error)) complete = false;
  }
  return { removed, complete };
}

/** The item is gone, or its folder is a file now, which holds nothing. */
function isGone(error: DomainError): boolean {
  return error.code === "NOT_FOUND" || error.code === "NOT_A_DIRECTORY";
}

/** A target folder under every name it may have got: the asked one, a storable one, a numbered one. */
async function* givenNames(roots: RootRegistry, asked: VfsPath): AsyncGenerator<VfsPath> {
  yield asked;
  const { name } = asked;
  const parent = asked.parent();
  const provider = roots.provider(asked.rootId);
  if (name === undefined || parent === undefined || asked.mount !== undefined || !provider.ok) return;
  const { nameRules } = provider.value.capabilities();
  const stored = nameRules === undefined ? name : safeName(name, nameRules);
  if (stored !== name) yield parent.child(stored);
  for (let n = 2; ; n += 1) {
    const numbered = parent.child(numberedName(stored, n));
    if (!(await provider.value.stat(numbered)).ok) return;
    yield numbered;
  }
}

/**
 * Processes whose command line is a worker of one of `jobIds` (Linux and Windows; elsewhere none).
 * A worker is recognised by its entry path and its job marker together, never by PID alone, so an
 * unrelated process that reused a PID is never killed.
 */
export async function findWorkerOrphans(
  workerEntry: string,
  jobArg: string,
  jobIds: ReadonlySet<string>,
  platform: NodeJS.Platform = process.platform,
): Promise<number[]> {
  return (await processCommandLines(platform))
    .filter(({ args }) => {
      const marker = args.find((arg) => arg.startsWith(jobArg));
      return args.includes(workerEntry) && marker !== undefined && jobIds.has(marker.slice(jobArg.length));
    })
    .map(({ pid }) => pid);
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
