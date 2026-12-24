import {
  type DomainError,
  type Entry,
  err,
  mayBeOtherItem,
  mayHaveGone,
  ok,
  type Result,
  type StepRef,
  type VfsPath,
} from "@fdash-app/domain";
import { single } from "./byte-sources.ts";
import type { ExecutionState } from "./execution-state.ts";
import { removeCopiedSource } from "./file-copy.ts";
import type { PlacedTarget } from "./folder-views.ts";
import { invalidTarget } from "./item-steps.ts";
import type { Remaining, StartedStep } from "./resumed-step.ts";
import { sameContents } from "./same-contents.ts";
import { makeTemporary } from "./temporary-file.ts";
import type { Item, Transfer } from "./transfer-item.ts";

/**
 * Ends a step that an earlier attempt did (almost); `undefined` when the item still has to go. An
 * item at the target that only looks like the copy is compared with the source first: when it holds
 * something else, or cannot be read, it is somebody's own, and the conflict policy decides about it.
 */
export async function finishResumed(
  { state, index, mode }: Transfer,
  item: Item,
  started: StartedStep,
  source: Result<Entry, DomainError>,
  remaining: Remaining,
): Promise<Result<void, DomainError> | undefined> {
  const { target } = started;
  // A copy takes what is at the source now.
  if (remaining.kind === "done" && remaining.other === true && mode === "copy") return undefined;
  let other = remaining.kind === "done" && remaining.other === true;
  if (remaining.kind === "compare") {
    const same = await sameContents(state, remaining.source, remaining.copy);
    if (!same.ok) return same;
    if (!same.value.same) {
      // A new item of the same size and time under the old name does not replace what was taken.
      if (mode === "copy") return undefined;
      const { intent } = started;
      other = mayBeOtherItem(intent.source, remaining.source) || mayHaveGone(intent, remaining.copy);
      if (!other) return undefined;
    }
  }
  if (other) {
    item.tally.partly = true;
    leaveOther(state, item.ref, item.from);
  }
  if (other || remaining.kind === "done" || (remaining.kind === "compare" && mode === "copy")) {
    const { seq } = state.startStep(item.ref, item.from);
    const bytes = started.intent.source.size ?? 0;
    if (source.ok) state.progress.addBytes(bytes);
    state.finishStep(seq, index, item.ref, "done", { source: item.from, target }, bytes);
    state.progress.addItems(1);
    return ok();
  }
  if (remaining.kind !== "compare") return undefined;
  const { source: entry, copy } = remaining;
  return state.window.add({
    operationIndex: index,
    ref: item.ref,
    source: entry,
    target,
    // The copy is the step's own, not something it would replace.
    replaced: undefined,
    tally: item.tally,
    run: async (partial) => {
      const other = await refuseItself(
        state,
        entry,
        { to: target, asked: item.requested, overwrite: true },
        partial,
      );
      if (!other.ok) return other;
      state.progress.addBytes(entry.size ?? 0);
      return ok("copied");
    },
    finish: () => removeCopiedSource(state, entry, target, { source: entry, copy }),
  });
}

/** Another item has the name of the one the job began to take: it stays, and no later operation deletes it. */
export function leaveOther(state: ExecutionState, ref: StepRef, path: VfsPath): void {
  state.kept.keep(ref);
  state.warn("Left alone, because it may not be the item the job began to move", path);
}

/** Before the source of a copy made by an earlier attempt goes: the copy must not be the source. */
async function refuseItself(
  state: ExecutionState,
  source: Entry,
  target: PlacedTarget,
  partial: VfsPath | undefined,
): Promise<Result<void, DomainError>> {
  const provider = state.provider(target.to);
  if (!provider.ok) return provider;
  if (partial === undefined) return err(invalidTarget(target.to));
  const probe = await makeTemporary(provider.value, partial, () =>
    provider.value.write(partial, single(new Uint8Array()), { overwrite: false }),
  );
  if (!probe.ok) return probe;
  const other = await state.views.refuseOntoItself(source.path, target, partial);
  await provider.value.remove(partial, { recursive: false });
  return other;
}
