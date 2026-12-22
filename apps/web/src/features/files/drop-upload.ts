import type { VfsPathDto } from "@fdash-app/contracts";
import type { DroppedItems } from "../drag/drag-environment.ts";
import type { UploadItems } from "./upload-job.ts";

/**
 * Files and folders dropped from the computer as one upload into `dir` (ADR-0029): each file with
 * its path from the dropped folder down, and every dropped folder (empty ones too), which the
 * upload job creates before the files arrive. A folder that exists already is used as it is; an
 * item of a folder's name that is not a folder is a conflict the core reports (`ALREADY_EXISTS`),
 * and nothing is uploaded.
 */
export function droppedUpload(
  dir: VfsPathDto,
  dropped: Pick<DroppedItems, "files" | "folders">,
): UploadItems {
  return {
    dir,
    files: dropped.files.map(({ folders, file }) => ({ path: [...folders, file.name], file })),
    folders: dropped.folders,
  };
}
