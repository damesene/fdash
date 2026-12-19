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
