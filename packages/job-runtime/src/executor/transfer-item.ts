import {
  type DomainError,
  type Entry,
  type EntryName,
  type IntendedStep,
  itemMark,
  ok,
  type Result,
  type StepRef,
  stepRef,
  type VfsPath,
} from "@fdash-app/domain";
import type { ExecutionState } from "./execution-state.ts";
import type { FolderMarker } from "./folder-markers.ts";
import type { TargetFolders, TransferMode } from "./into-itself.ts";
import type { Tally } from "./step-window.ts";

/** One copy or move operation being carried out. */
export interface Transfer {
  readonly state: ExecutionState;
  readonly index: number;
  readonly mode: TransferMode;
  readonly targetFolders: TargetFolders;
  /** In the target folder of the whole operation (or below it) while its contents go there. */
  marker?: FolderMarker;
}

/** One item of it: where it is, where it should go, and the folder it counts for. */
export interface Item {
  readonly from: VfsPath;
  readonly requested: VfsPath;
  readonly relative: readonly EntryName[];
  readonly ref: StepRef;
  readonly tally: Tally;
}

export function itemOf(
  { index }: Transfer,
  from: VfsPath,
  requested: VfsPath,
  relative: readonly EntryName[],
  tally: Tally,
): Item {
  return { from, requested, relative, ref: stepRef(index, relative), tally };
}

/**
 * What is recorded of a folder before it goes to `target`. Never `weak`: what a folder holds is decided
 * one by one, and only an empty one is removed.
 */
export function stepOf({ index }: Transfer, item: Item, source: Entry, target: VfsPath): IntendedStep {
  return {
    operationIndex: index,
    ref: item.ref,
    source: item.from,
    target,
    intent: { source: itemMark(source) },
  };
}

/** Records an item that stays where it is. `counted` is what the scan counted for it. */
export function skip(
  { state, index }: Transfer,
  item: Item,
  target: VfsPath,
  counted: Entry | undefined,
  end: "skipped" | "kept",
): Result<void, DomainError> {
  const { seq } = state.startStep(item.ref, item.from);
  state.finishStep(seq, index, item.ref, end, { source: item.from, target });
  if (counted !== undefined) {
    state.progress.addItems(1);
    state.progress.addBytes(counted.size ?? 0);
  }
  item.tally.partly = true;
  return ok();
}
