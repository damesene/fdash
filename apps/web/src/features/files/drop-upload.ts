import type { VfsPathDto } from "@fdash/contracts";
import type { ClientResult, CoreClient } from "@fdash/web-core";
import type { DroppedItems } from "../drag/drag-environment.ts";
import type { UploadGroup } from "./use-file-actions.ts";

/** How long to wait between looks at the folder job, and how many looks before giving up. */
const POLL_MS = 100;
const POLL_LIMIT = 600;

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Files dropped from the computer as upload groups, one per folder below `dir`, after creating the
 * dropped folder tree (empty folders included) as one job, waited for. A folder that exists already
 * is used as it is; an item of a folder's name that is not a folder is a conflict the core reports
 * (`ALREADY_EXISTS`), and nothing is uploaded.
 */
export async function prepareDroppedUpload(
  client: CoreClient,
  dir: VfsPathDto,
  dropped: Pick<DroppedItems, "files" | "folders">,
  pause: (ms: number) => Promise<void> = wait,
): Promise<ClientResult<readonly UploadGroup[]>> {
  const groups = new Map<string, { dir: VfsPathDto; files: File[] }>();
  for (const { folders, file } of dropped.files) {
    const key = JSON.stringify(folders);
    const group = groups.get(key) ?? { dir: { ...dir, segments: [...dir.segments, ...folders] }, files: [] };
    group.files.push(file);
    groups.set(key, group);
  }
  const folders = new Map<string, readonly string[]>();
  for (const path of [...dropped.folders, ...dropped.files.map((file) => file.folders)]) {
    if (path.length > 0) folders.set(JSON.stringify(path), path);
  }
  if (folders.size > 0) {
    const created = await createFolders(client, dir, [...folders.values()], pause);
    if (!created.ok) return created;
  }
  return { ok: true, value: [...groups.values()] };
}

/** Creates the folders below `dir` in one job and waits until it ends. */
async function createFolders(
  client: CoreClient,
  dir: VfsPathDto,
  folders: readonly (readonly string[])[],
  pause: (ms: number) => Promise<void>,
): Promise<ClientResult<null>> {
  const plan = await client.foldersPlan({ parent: dir, folders: folders.map((path) => [...path]) });
  if (!plan.ok) return plan;
  const job = await client.submitJob({ planId: plan.value.id });
  if (!job.ok) {
    await client.discardPlan(plan.value.id);
    return job;
  }
  for (let look = 0; look < POLL_LIMIT; look += 1) {
    const state = await client.getJob(job.value.id);
    if (!state.ok) return state;
    if (state.value.status === "succeeded") return { ok: true, value: null };
    if (["failed", "cancelled", "interrupted"].includes(state.value.status)) {
      const error = state.value.error ?? { code: "IO_ERROR", message: "Cannot create the folders" };
      return { ok: false, error: { kind: "api", code: error.code, message: error.message } };
    }
    await pause(POLL_MS);
  }
  return { ok: false, error: { kind: "network", message: "Creating the folders takes too long" } };
}
