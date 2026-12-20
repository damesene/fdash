import { formatPathText, type VfsPathDto } from "@fdash/contracts";
import type { ClientResult, CoreClient } from "@fdash/web-core";
import type { DroppedFile } from "../drag/drag-environment.ts";
import type { UploadGroup } from "./use-file-actions.ts";

/** How long to wait between looks at a folder job, and how many looks before giving up. */
const POLL_MS = 100;
const POLL_LIMIT = 600;

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Files dropped from the computer as upload groups, one per folder below `dir`, after creating
 * the folders that do not exist yet (parents first, each as a new-folder job, waited for). A folder
 * that exists already is used as it is.
 */
export async function prepareDroppedUpload(
  client: CoreClient,
  dir: VfsPathDto,
  dropped: readonly DroppedFile[],
  pause: (ms: number) => Promise<void> = wait,
): Promise<ClientResult<readonly UploadGroup[]>> {
  const groups = new Map<string, { dir: VfsPathDto; files: File[] }>();
  for (const { folders, file } of dropped) {
    const key = JSON.stringify(folders);
    const group = groups.get(key) ?? { dir: { ...dir, segments: [...dir.segments, ...folders] }, files: [] };
    group.files.push(file);
    groups.set(key, group);
  }
  const folders = new Map<string, readonly string[]>();
  for (const { folders: path } of dropped) {
    for (let depth = 1; depth <= path.length; depth += 1) {
      const prefix = path.slice(0, depth);
      folders.set(JSON.stringify(prefix), prefix);
    }
  }
  const ordered = [...folders.values()].sort((a, b) => a.length - b.length);
  for (const path of ordered) {
    const created = await ensureFolder(client, dir, path, pause);
    if (!created.ok) return created;
  }
  return { ok: true, value: [...groups.values()] };
}

async function ensureFolder(
  client: CoreClient,
  dir: VfsPathDto,
  path: readonly string[],
  pause: (ms: number) => Promise<void>,
): Promise<ClientResult<null>> {
  const parent: VfsPathDto = { ...dir, segments: [...dir.segments, ...path.slice(0, -1)] };
  const name = path.at(-1) ?? "";
  const existing = await client.stat(formatPathText({ ...parent, segments: [...parent.segments, name] }));
  if (existing.ok) return { ok: true, value: null };
  if (existing.error.kind !== "api" || existing.error.code !== "NOT_FOUND") return existing;
  const plan = await client.mkdirPlan({ parent, name });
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
      const error = state.value.error ?? { code: "IO_ERROR", message: `Cannot create ${name}` };
      return { ok: false, error: { kind: "api", code: error.code, message: error.message } };
    }
    await pause(POLL_MS);
  }
  return { ok: false, error: { kind: "network", message: `Creating ${name} takes too long` } };
}
