import type { JobId } from "./ids.ts";
import type { VfsPath } from "./vfs-path.ts";

const PREFIX = ".fdash-partial-";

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
