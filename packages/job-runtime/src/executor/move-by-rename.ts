import type { DomainError, Entry, Result, StepRef, VfsPath } from "@fdash-app/domain";
import { ok } from "@fdash-app/domain";
import type { ExecutionState } from "./execution-state.ts";
import { scanTree } from "./scanner.ts";

/**
 * A move on one device: one rename of the whole item when the target is free or may be replaced.
 * `notRenamed` when it must be walked instead (merging into an existing folder, or the rename
 * crossed a device inside a root).
 */
export async function tryRename(
  state: ExecutionState,
  index: number,
  ref: StepRef,
  entry: Entry,
  to: VfsPath,
): Promise<Result<"renamed" | "skipped" | "notRenamed", DomainError>> {
  const decision = await state.conflicts.decide(entry, to);
  if (!decision.ok) return decision;
  if (decision.value.action === "skip") {
    const { seq } = state.startStep(ref, entry.path);
    state.finishStep(seq, index, ref, "skipped", { source: entry.path, target: to });
    state.progress.addItems(1);
    return ok("skipped");
  }
  if (decision.value.existing !== undefined && !decision.value.overwrite) {
    // An existing folder to merge into: the walk below adds what it finds to the totals.
    return walkInstead(state, entry);
  }
  const target = decision.value.to;
  const { seq } = state.startStep(ref, entry.path);
  const renamed =
    entry.path.rootKey === target.rootKey
      ? await renameInRoot(state, entry.path, target, decision.value.overwrite)
      : await state.input.roots.renameAcrossRoots(entry.path, target, {
          overwrite: decision.value.overwrite,
        });
  if (!renamed.ok) {
    if (renamed.error.code === "UNSUPPORTED") {
      return walkInstead(state, entry);
    }
    state.failStep(seq, index, ref, renamed.error, { source: entry.path, target });
    return renamed;
  }
  state.finishStep(seq, index, ref, "done", { source: entry.path, target });
  state.progress.addItems(1);
  return ok("renamed");
}

async function renameInRoot(
  state: ExecutionState,
  from: VfsPath,
  to: VfsPath,
  overwrite: boolean,
): Promise<Result<void, DomainError>> {
  const provider = state.provider(from);
  return provider.ok ? provider.value.rename(from, to, { overwrite }) : provider;
}

/** The item is walked instead of renamed: its contents join the totals (the item itself is counted). */
async function walkInstead(state: ExecutionState, entry: Entry): Promise<Result<"notRenamed", DomainError>> {
  const totals = { items: 0, bytes: 0 };
  const scanned = await scanTree(state, entry.path, totals, true);
  if (!scanned.ok) return scanned;
  state.progress.addTotals(totals.items - 1, totals.bytes);
  return ok("notRenamed");
}
