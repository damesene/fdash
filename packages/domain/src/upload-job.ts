import type { EntryName } from "./entry-name.ts";
import { type DomainError, domainError } from "./errors.ts";
import type { JobId, UserId } from "./ids.ts";
import type { Job } from "./job.ts";
import { type JobLabel, MAX_LABEL_NAMES } from "./job-label.ts";
import { err, ok, type Result } from "./result.ts";
import type { VfsPath } from "./vfs-path.ts";

/**
 * An upload as a job (owner decision 2026-12-21, ADR-0029): the files and folders of one user
 * action (an Upload, a drop, a share) go into one target folder as one job. The server writes the
 * bytes the browser streams; the job only describes what comes and how far it is.
 */

/** Most files and folders one upload names (the plan routes' `MAX_PLAN_SOURCES`). */
export const MAX_UPLOAD_ITEMS = 50_000;

/** A file the browser will send: its path below the target (its name last) and its size. */
export interface UploadFileSpec {
  readonly path: readonly EntryName[];
  readonly size: number;
}

/**
 * What an existing name does: `ask` refuses it (the client asks before the job starts and comes
 * back with another policy), `overwrite` replaces a file, `rename` picks `name (2).ext`.
 */
export type UploadConflictPolicy = "ask" | "overwrite" | "rename";

/** Everything one upload job receives. */
export interface UploadRun {
  readonly target: VfsPath;
  /** In the order the browser sends them; the index of a file is its place here. */
  readonly files: readonly UploadFileSpec[];
  /** Folders to create below the target (empty ones too), as paths of names. */
  readonly folders: readonly (readonly EntryName[])[];
  readonly conflictPolicy: UploadConflictPolicy;
}

/** Why an upload stopped without the user cancelling it. */
export type UploadInterruption = "clientGone" | "serverRestarted" | "stalled";

const INTERRUPTION_TEXT: Record<UploadInterruption, string> = {
  clientGone: "The browser stopped sending the upload",
  serverRestarted: "fdash restarted during the upload",
  stalled: "No file of the upload arrived for too long",
};

/** The error an interrupted upload fails with; it cannot be resumed, only uploaded again. */
export function uploadInterrupted(reason: UploadInterruption): DomainError {
  return domainError("UPLOAD_INTERRUPTED", INTERRUPTION_TEXT[reason], { reason });
}

const keyOf = (path: readonly EntryName[]): string => JSON.stringify(path);

/**
 * Every folder the upload creates, shallow ones first: the listed folders and the folders of every
 * file, each once.
 */
export function uploadFolders(run: Pick<UploadRun, "files" | "folders">): (readonly EntryName[])[] {
  const folders = new Map<string, readonly EntryName[]>();
  const add = (path: readonly EntryName[]) => {
    for (let depth = 1; depth <= path.length; depth += 1) {
      const folder = path.slice(0, depth);
      folders.set(keyOf(folder), folder);
    }
  };
  for (const folder of run.folders) add(folder);
  for (const file of run.files) add(file.path.slice(0, -1));
  return [...folders.values()].sort((a, b) => a.length - b.length);
}

/** An upload's label: its top-level names (a dropped folder by its name) and the target. */
export function uploadLabel(run: Pick<UploadRun, "target" | "files" | "folders">): JobLabel {
  const top = new Set<EntryName>();
  for (const path of [...run.files.map((file) => file.path), ...run.folders]) {
    const [first] = path;
    if (first !== undefined) top.add(first);
  }
  const all = [...top];
  return {
    kind: "upload",
    items: { names: all.slice(0, MAX_LABEL_NAMES), count: all.length },
    target: run.target,
  };
}

/** Why the items of `run` cannot be one upload, or `undefined` when they can. */
function invalidItems(run: UploadRun): string | undefined {
  if (run.files.length + run.folders.length === 0) return "An upload needs at least one file or folder";
  if (run.files.length + run.folders.length > MAX_UPLOAD_ITEMS) {
    return `An upload names at most ${MAX_UPLOAD_ITEMS} files and folders`;
  }
  const folders = new Set(uploadFolders(run).map(keyOf));
  const files = new Set<string>();
  for (const file of run.files) {
    if (file.path.length === 0) return "A file of an upload needs a name";
    if (!Number.isSafeInteger(file.size) || file.size < 0)
      return "A file size must be a whole number of bytes";
    const key = keyOf(file.path);
    if (files.has(key)) return "An upload names a file twice";
    if (folders.has(key)) return "An upload names one path as a file and as a folder";
    files.add(key);
  }
  if (run.folders.some((folder) => folder.length === 0)) return "A folder of an upload needs a name";
  return undefined;
}

/**
 * A new upload job (status `queued`; the coordinator starts it at once): labelled with what comes
 * (`uploadLabel`), its totals known from the start, so its progress counts bytes and files.
 */
export function createUploadJob(input: {
  readonly id: JobId;
  readonly ownerId: UserId;
  readonly run: UploadRun;
  readonly now: number;
}): Result<Job, DomainError> {
  const problem = invalidItems(input.run);
  if (problem !== undefined) return err(domainError("VALIDATION_ERROR", problem));
  const bytesTotal = input.run.files.reduce((sum, file) => sum + file.size, 0);
  return ok({
    id: input.id,
    kind: "upload",
    status: "queued",
    ownerId: input.ownerId,
    label: uploadLabel(input.run),
    progress: {
      phase: "working",
      bytesDone: 0,
      bytesTotal,
      itemsDone: 0,
      itemsTotal: input.run.files.length,
    },
    createdAt: input.now,
    attempt: 1,
  });
}
