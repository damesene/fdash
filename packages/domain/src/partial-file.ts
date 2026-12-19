import type { JobId } from "./ids.ts";
import type { VfsPath } from "./vfs-path.ts";

const PREFIX = ".fdash-partial-";

/** Name of the temporary file a copy step writes before renaming it into place (brief 7.5). */
export function partialFileName(jobId: JobId, seq: number): string {
  return `${PREFIX}${jobId}-${seq}`;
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
  return name.startsWith(prefix) && /^[0-9]+$/.test(name.slice(prefix.length));
}
