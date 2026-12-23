import type { JobDto, VfsPathDto } from "@fdash-app/contracts";
import type { CallOptions, ClientResult, CoreClient, CoreSignal, UploadFile } from "@fdash-app/web-core";

/**
 * Uploads as jobs (owner decision 2026-12-21, ADR-0029): one user action (Upload, a drop, a share)
 * is one job on the server, created first with every file's name and size, then fed the files one
 * after another. The job's state is the server's: it shows on every device, and its X cancels it.
 */

/** A file of an upload: its path below the upload's folder (its own name last). */
export interface UploadItem {
  readonly path: readonly string[];
  readonly file: UploadFile;
}

/** What one upload sends into one folder: files, and folders to create (a drop, empty ones too). */
export interface UploadItems {
  readonly dir: VfsPathDto;
  readonly files: readonly UploadItem[];
  readonly folders: readonly (readonly string[])[];
}

/** Files chosen or shared, all straight into `dir`. */
export function flatUpload(dir: VfsPathDto, files: readonly UploadFile[]): UploadItems {
  return { dir, files: files.map((file) => ({ path: [file.name], file })), folders: [] };
}

/** The upload without the files at `indexes` (the user skipped them). */
export function withoutFiles(items: UploadItems, indexes: readonly number[]): UploadItems {
  const skipped = new Set(indexes);
  return { ...items, files: items.files.filter((_file, index) => !skipped.has(index)) };
}

/** How starting an upload went: the job, or the files whose names exist (nothing was created). */
export type UploadStart =
  | { readonly kind: "started"; readonly job: JobDto }
  | { readonly kind: "exists"; readonly files: readonly number[] };

/** Starts the upload job; `ask` answers existing names instead of starting. */
export async function startUpload(
  client: CoreClient,
  items: UploadItems,
  conflictPolicy: "ask" | "overwrite" | "rename",
  options: CallOptions = {},
): Promise<ClientResult<UploadStart>> {
  const created = await client.createUploadJob(
    {
      body: {
        targetDir: items.dir,
        files: items.files.map(({ path, file }) => ({ path: [...path], size: file.size })),
        folders: items.folders.map((folder) => [...folder]),
        conflictPolicy,
      },
    },
    options,
  );
  if (!created.ok) return created;
  const answer = created.value;
  return {
    ok: true,
    value:
      answer.outcome === "started"
        ? { kind: "started", job: answer.job }
        : { kind: "exists", files: answer.files },
  };
}

/**
 * Sends the files of a started upload, one after another, in the order it was created with. Stops
 * at the first failure (the server ended the job then, or cannot be reached) and when `signal`
 * aborts: the job was cancelled, from here or another device. `onJob` gets the job after each file.
 */
export async function sendUploadFiles(
  client: CoreClient,
  jobId: string,
  files: readonly UploadItem[],
  signal: AbortSignal,
  onJob: (job: JobDto) => void,
): Promise<ClientResult<null>> {
  for (const [index, { file }] of files.entries()) {
    if (signal.aborted) break;
    const sent = await client.sendUploadFile(jobId, index, file, { signal });
    if (!sent.ok) return sent;
    onJob(sent.value.job);
  }
  return { ok: true, value: null };
}

/**
 * Aborts `controller` when the server says upload `jobId` stopped running (cancelled from any
 * device, failed) or was removed, so the browser stops sending at once. Returns the unsubscribe.
 */
export function stopWhenJobEnds(client: CoreClient, jobId: string, controller: AbortController): () => void {
  return client.subscribe((signal: CoreSignal) => {
    if (signal.type !== "event") return;
    const { message } = signal;
    if (
      message.type === "job.updated" &&
      message.payload.job.id === jobId &&
      message.payload.job.status !== "running"
    ) {
      controller.abort();
    }
    if (message.type === "job.removed" && message.payload.id === jobId) controller.abort();
  });
}
