import { type EntryName, parseEntryName, splitExtension } from "./entry-name.ts";
import { type DomainError, domainError } from "./errors.ts";
import type { JobId, PlanId, UserId } from "./ids.ts";
import type { Job } from "./job.ts";
import { type JobLabel, labelItems } from "./job-label.ts";
import type { Operation } from "./operation.ts";
import { createPlan, type Plan } from "./plan.ts";
import { err, ok, type Result } from "./result.ts";
import type { VfsPath } from "./vfs-path.ts";

/**
 * A download as a job (owner decision 2026-12-21, ADR-0033): a folder, or several items of one
 * folder, packed by a plugin operation of the `download` role into one file that the server
 * streams to the browser. Nothing is written to disk; the job cannot be resumed.
 */

/** Most items one download names (the plan routes' `MAX_PLAN_SOURCES`). */
export const MAX_DOWNLOAD_ITEMS = 50_000;

/** Everything one download job needs while it runs (kept in memory, never stored). */
export interface DownloadRun {
  /** The plugin and its operation with the `download` role. */
  readonly pluginId: string;
  readonly operationId: string;
  /** The items packed, all in one folder. */
  readonly sources: readonly VfsPath[];
  /** The file name the browser saves (`photos.zip`). */
  readonly fileName: EntryName;
  /** The file's MIME type, from the operation's role. */
  readonly mime: string;
}

/** Why a download stopped without the user cancelling it. */
export type DownloadInterruption = "serverRestarted" | "notFetched";

const INTERRUPTION_TEXT: Record<DownloadInterruption, string> = {
  serverRestarted: "fdash restarted during the download",
  notFetched: "The browser did not fetch the download",
};

/** The error an interrupted download fails with; it cannot be resumed, only started again. */
export function downloadInterrupted(reason: DownloadInterruption): DomainError {
  return domainError("DOWNLOAD_INTERRUPTED", INTERRUPTION_TEXT[reason], { reason });
}

/**
 * The name of the downloaded file: the one item's name, or the name of the folder holding several
 * items (a mount's root: its archive's name without the extension; a configured root: its id),
 * followed by `extension` (`.zip`).
 */
export function downloadFileName(
  sources: readonly VfsPath[],
  extension: string,
): Result<EntryName, DomainError> {
  const [first] = sources;
  if (first === undefined) return err(domainError("VALIDATION_ERROR", "A download needs at least one item"));
  return parseEntryName(`${baseName(sources.length === 1 ? first : first.parent(), first)}${extension}`);
}

function baseName(path: VfsPath | undefined, item: VfsPath): string {
  if (path === undefined) return item.rootId;
  const name = path.name;
  if (name !== undefined) return name;
  const source = path.mount?.source.name;
  return source === undefined ? path.rootId : splitExtension(source).stem || source;
}

/** Why `sources` cannot be one download, or `undefined` when they can. */
function invalidSources(sources: readonly VfsPath[]): string | undefined {
  const [first, ...rest] = sources;
  if (first === undefined) return "A download needs at least one item";
  if (sources.length > MAX_DOWNLOAD_ITEMS) return `A download names at most ${MAX_DOWNLOAD_ITEMS} items`;
  if (sources.some((path) => path.isRoot)) return "A root cannot be downloaded as one file";
  const parent = first.parent();
  const seen = new Set<string>([first.toString()]);
  for (const path of rest) {
    const above = path.parent();
    if (parent === undefined || above === undefined || !above.equals(parent)) {
      return "The items of a download must be in one folder";
    }
    const key = path.toString();
    if (seen.has(key)) return "A download names an item twice";
    seen.add(key);
  }
  return undefined;
}

/** A download's label: the items and the file name. */
export function downloadLabel(run: Pick<DownloadRun, "sources" | "fileName">): JobLabel {
  return { kind: "download", items: labelItems(run.sources), fileName: run.fileName };
}

/**
 * A new download job (status `queued`): it starts only when the browser fetches it. It holds no
 * plan: what it runs ({@link downloadPlan}) lives with its run in memory.
 */
export function createDownloadJob(input: {
  readonly id: JobId;
  readonly ownerId: UserId;
  readonly run: DownloadRun;
  readonly now: number;
}): Result<Job, DomainError> {
  const problem = invalidSources(input.run.sources);
  if (problem !== undefined) return err(domainError("VALIDATION_ERROR", problem));
  return ok({
    id: input.id,
    kind: "download",
    status: "queued",
    ownerId: input.ownerId,
    label: downloadLabel(input.run),
    progress: { phase: "scanning", bytesDone: 0, itemsDone: 0 },
    createdAt: input.now,
    attempt: 1,
  });
}

/**
 * What a download runs: one `pluginOperation` step of its plugin with the items as inputs and no
 * declared outputs (its one output is the stream to the browser, named by the file name only).
 * Used to find the plugins it needs and the mounts it reads; never validated as a plan of files.
 */
export function downloadPlan(id: PlanId, run: DownloadRun): Plan {
  const operation: Operation = {
    type: "pluginOperation",
    pluginId: run.pluginId,
    operationId: run.operationId,
    input: null,
    inputs: run.sources,
    declaredOutputs: [],
  };
  return createPlan({
    id,
    title: run.fileName,
    origin: { kind: "plugin", pluginId: run.pluginId },
    operations: [operation],
    conflictPolicy: "overwrite",
  });
}
