import type { Brand } from "./brand.ts";
import type { DomainErrorCode } from "./errors.ts";
import type { EntryName } from "./entry-name.ts";
import type { VfsPath } from "./vfs-path.ts";

/**
 * Stable identity of a step: operation index plus the path relative to the operation's source.
 * Resume skips steps by identity, so it stays correct when directory contents change between runs.
 */
export type StepRef = Brand<string, "StepRef">;

export function stepRef(operationIndex: number, relative: readonly EntryName[]): StepRef {
  return `${operationIndex}:${relative.join("/")}` as StepRef;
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
