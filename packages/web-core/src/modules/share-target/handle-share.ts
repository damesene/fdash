import type { VfsPathDto } from "@fdash-app/contracts";
import type { UploadFile } from "../../ports/core-client.ts";
import type { SharedFilesSource } from "../../ports/shared-files.ts";

/** Uploads files into a folder through the app's upload path; `false` when it cannot start now. */
export type UploadInto = (dir: VfsPathDto, files: readonly UploadFile[]) => Promise<boolean>;

/** Asks the user where shared files go; `null` drops them. */
export type AskFolder = (files: readonly UploadFile[]) => Promise<VfsPathDto | null>;

/** How handling a share ended. */
export type ShareOutcome = "uploaded" | "dropped" | "empty" | "busy";

/**
 * Handles share `id` (brief 11.9): takes its files, asks for a folder and uploads them there. The
 * stored files are removed once uploaded or dropped; when the upload cannot start (another one
 * runs), they stay, so opening the share again retries.
 */
export async function handleShare(
  source: SharedFilesSource,
  id: string,
  askFolder: AskFolder,
  upload: UploadInto,
): Promise<ShareOutcome> {
  const files = await source.take(id);
  if (files.length === 0) {
    await source.discard(id);
    return "empty";
  }
  const dir = await askFolder(files);
  if (dir === null) {
    await source.discard(id);
    return "dropped";
  }
  if (!(await upload(dir, files))) return "busy";
  await source.discard(id);
  return "uploaded";
}
