import type { Brand } from "./brand.ts";
import type { EntryName } from "./entry-name.ts";
import type { DomainErrorCode } from "./errors.ts";
import { decodeSegment, encodeSegment, type VfsPath } from "./vfs-path.ts";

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

/** The parts of a ref made by {@link stepRef}; `undefined` for any other text. */
export function parseStepRef(
  ref: StepRef,
): { readonly operationIndex: number; readonly relative: readonly EntryName[] } | undefined {
  const [, index, rest] = /^(\d+):(.*)$/s.exec(ref) ?? [];
  if (index === undefined || rest === undefined) return undefined;
  const relative: EntryName[] = [];
  for (const segment of rest === "" ? [] : rest.split("/")) {
    const name = decodeSegment(segment);
    if (!name.ok) return undefined;
    relative.push(name.value);
  }
  return { operationIndex: Number(index), relative };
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
