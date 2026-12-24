import {
  type DomainError,
  type Entry,
  isMarkedItem,
  isUnchanged,
  mayBeOtherItem,
  mayHaveGone,
  ok,
  type RecordedOutcome,
  type Result,
  stepLanded,
  type VfsPath,
  wasRenamed,
} from "@fdash-app/domain";
import type { ExecutionState } from "./execution-state.ts";

export type StartedStep = Extract<RecordedOutcome, { status: "started" }>;

/**
 * What is left of a step an earlier attempt began and did not report:
 * - `done`: the item is at the target, nothing is left. `other`: its old name holds an item that is not
 *   part of the step (a log file began anew) or cannot be told from one, so nothing is to be made of it,
 *   also when nothing shows that the step had begun;
 * - `compare`: the source is still there and the target has its kind, size and time, or its copy was
 *   recorded as made. A file the user put there meanwhile can be the same: only equal contents make it
 *   the copy;
 * - `into`: a folder whose target exists; its contents go there;
 * - `again`: nothing proves that the step happened, so it is decided and done afresh.
 */
export type Remaining =
  | { readonly kind: "done"; readonly other?: true }
  | { readonly kind: "compare"; readonly source: Entry; readonly copy: Entry }
  | { readonly kind: "into"; readonly target: VfsPath }
  | { readonly kind: "again" };

/**
 * Compares what the attempt recorded before the step (`StepIntent`) with what is there now. A
 * source that is gone while the target does not prove the step is a lost file: its lookup error is
 * the answer, never a success (brief 7.4).
 */
export async function remainingOf(
  state: ExecutionState,
  started: StartedStep,
  source: Result<Entry, DomainError>,
): Promise<Result<Remaining, DomainError>> {
  if (!source.ok && source.error.code !== "NOT_FOUND") return source;
  const found = await state.stat(started.target);
  if (!found.ok && found.error.code !== "NOT_FOUND") return found;
  const target = found.ok ? found.value : undefined;
  const landed = stepLanded(started.intent, target, source.ok ? source.value : undefined);
  if (!source.ok) return landed ? ok({ kind: "done" }) : source;
  // The source's name holds another item by now, which a later step may have put there.
  if (target !== undefined && wasRenamed(started.intent, target, source.value)) return ok({ kind: "done" });
  // Not every target keeps the time of a file, so a copy that was made may not look like one.
  if (
    target !== undefined &&
    copyMayBeAll(started, target) &&
    isUnchanged(started.intent.source, source.value)
  ) {
    return ok({ kind: "compare", source: source.value, copy: target });
  }
  // The target exists. Whatever it holds, it may be all that is left of the recorded item: that one may
  // have gone there, and the user may have changed it since.
  if (target !== undefined && !landed && !isRecorded(started, source.value, target)) {
    return ok({ kind: "done", other: true });
  }
  if (source.value.kind === "directory") {
    if (target?.kind !== "directory") return ok({ kind: "again" });
    // Still the folder itself, before a rename to another case of its name.
    const same = await state.conflicts.isOneItem(source.value, target);
    if (!same.ok) return same;
    return ok(same.value ? { kind: "again" } : { kind: "into", target: started.target });
  }
  if (!landed || target === undefined) return ok({ kind: "again" });
  if (isUnchanged(started.intent.source, source.value)) {
    return ok({ kind: "compare", source: source.value, copy: target });
  }
  // The item itself, changed since it was copied: the copy is outdated. Else the target may be all that
  // is left of the recorded item.
  return ok(
    isMarkedItem(started.intent.source, source.value) && !mayHaveGone(started.intent, target)
      ? { kind: "again" }
      : { kind: "done", other: true },
  );
}

/** Whether the copy was made, and the source's number and creation time do not prove that it is still there. */
function copyMayBeAll({ intent }: StartedStep, target: Entry): boolean {
  return intent.copied === true && mayHaveGone(intent, target);
}

/**
 * Whether `source` is the item the step was about to take, changed or not, as far as that can be told.
 * `target` holds something else than its copy, which may still be all that is left of it, edited since.
 */
function isRecorded({ intent }: StartedStep, source: Entry, target: Entry): boolean {
  const unchanged = isUnchanged(intent.source, source);
  if (mayHaveGone(intent, target) && !unchanged) return false;
  if (isMarkedItem(intent.source, source)) return true;
  // A folder changes with its contents, which are decided one by one.
  if (source.kind === "directory") return intent.source.kind === "directory";
  return unchanged && !mayBeOtherItem(intent.source, source);
}
