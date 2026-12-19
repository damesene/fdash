import type { Brand } from "./brand.ts";
import type { EntryName } from "./entry-name.ts";
import type { DomainErrorCode } from "./errors.ts";
import { encodeSegment, type VfsPath } from "./vfs-path.ts";

/**
 * Stable identity of a step: operation index plus the path relative to the operation's source.
 * Resume skips steps by identity, so it stays correct when directory contents change between runs.
 *
 * Format (version 1, versioned with the SQLite schema that stores it in `job_steps`):
 * `<operationIndex>:<segment>/<segment>`, each segment in canonical text form (`encodeSegment`).
 * So the ref is well-formed Unicode (escaped bytes are `%XX`, never lone surrogates that SQLite
 * TEXT or other languages would mangle) and unambiguous (a `/` inside a name is `%2F`).
 */
export type StepRef = Brand<string, "StepRef">;

export function stepRef(operationIndex: number, relative: readonly EntryName[]): StepRef {
  return `${operationIndex}:${relative.map(encodeSegment).join("/")}` as StepRef;
}

export type JobStepStatus = "done" | "skipped" | "failed";

/** One concrete unit of work (one file copied, one directory created), recorded as it completes. */
export interface JobStep {
  readonly seq: number;
  readonly operationIndex: number;
  readonly ref: StepRef;
  readonly source?: VfsPath;
  readonly target?: VfsPath;
  readonly status: JobStepStatus;
  readonly bytes: number;
  readonly errorCode?: DomainErrorCode;
}
