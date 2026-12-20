import type { JobId } from "./ids.ts";
import type { VfsPath } from "./vfs-path.ts";

const PREFIX = ".fdash-partial-";
const UPLOAD_PREFIX = ".fdash-upload-";
const UPLOAD_ID = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * Name of the temporary file a step writes before renaming it into place (brief 7.5). A plugin
 * operation step writes several outputs; each gets its own `part` number.
 */
export function partialFileName(jobId: JobId, seq: number, part?: number): string {
  return part === undefined ? `${PREFIX}${jobId}-${seq}` : `${PREFIX}${jobId}-${seq}-${part}`;
}

/**
 * True when `path` names a temporary file of job `jobId`. The supervisor deletes an announced
 * temporary file only when this holds, so a worker cannot make the server delete anything else.
 */
export function isPartialFileFor(path: VfsPath, jobId: JobId): boolean {
  const name = path.name;
  if (name === undefined) {
    return false;
  }
  const prefix = `${PREFIX}${jobId}-`;
  return name.startsWith(prefix) && /^[0-9]+(?:-[0-9]+)?$/.test(name.slice(prefix.length));
}

/**
 * Where a step may put a partial file (the supervisor deletes announced partial files by this rule):
 * in the target's directory for a copy or a file output, anywhere below a directory output.
 */
export function isPartialLocationAllowed(
  partial: VfsPath,
  target: VfsPath,
  kind: "file" | "directory",
): boolean {
  const directory = partial.parent();
  if (directory === undefined) {
    return false;
  }
  if (kind === "directory") {
    return target.contains(directory);
  }
  const targetDirectory = target.parent();
  return targetDirectory?.equals(directory) === true;
}

/** Name of the temporary file an upload writes before renaming it into place (`id` from `IdGenerator`). */
export function uploadTempFileName(id: string): string {
  return `${UPLOAD_PREFIX}${id}`;
}

/**
 * True when `name` is exactly an upload's temporary file name (`.fdash-upload-<id>`, the id made of
 * letters, digits, `-` and `_`). Leftovers of uploads cut off by a crash are removed only when this
 * holds, so no other file is ever touched.
 */
export function isUploadTempFileName(name: string): boolean {
  return name.startsWith(UPLOAD_PREFIX) && UPLOAD_ID.test(name.slice(UPLOAD_PREFIX.length));
}
