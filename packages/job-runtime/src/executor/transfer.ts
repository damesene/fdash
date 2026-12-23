import {
  type DomainError,
  type Entry,
  type EntryName,
  err,
  type IntendedStep,
  itemMark,
  ok,
  type Result,
  type StepRef,
  stepRef,
  type VfsPath,
} from "@fdash-app/domain";
import type { TargetDecision } from "./conflict-resolver.ts";
import type { ExecutionState } from "./execution-state.ts";
import { removeCopiedSource } from "./file-copy.ts";
import { intoItself, type TargetFolders, type TransferMode, targetFoldersOf } from "./into-itself.ts";
import { canCopy, renameTo, takeItem } from "./item-steps.ts";
import { type Remaining, remainingOf, type StartedStep } from "./resumed-step.ts";
import { scanTree } from "./scanner.ts";
import type { Tally } from "./step-window.ts";

/** One copy or move operation being carried out. */
interface Transfer {
  readonly state: ExecutionState;
  readonly index: number;
  readonly mode: TransferMode;
  readonly targetFolders: TargetFolders;
}

/** One item of it: where it is, where it should go, and the folder it counts for. */
interface Item {
  readonly from: VfsPath;
  readonly requested: VfsPath;
  readonly relative: readonly EntryName[];
  readonly ref: StepRef;
  readonly tally: Tally;
}

/**
 * Copy or move of one operation (brief 7.5): folders are walked depth first and merged into
 * existing folders, files go through a partial file renamed into place, symlinks are recreated only
 * when their target stays in the target's root. A move on one device is a single rename; across
 * devices it is copy, sync, verify, delete, file by file, so a cancelled or crashed move never
 * loses a file. Files and links are prepared here and run by the `StepWindow`.
 */
export async function transfer(
  state: ExecutionState,
  index: number,
  mode: TransferMode,
  from: VfsPath,
  to: VfsPath,
): Promise<Result<void, DomainError>> {
  const work: Transfer = { state, index, mode, targetFolders: new Set() };
  return transferItem(work, itemOf(work, from, to, [], { partly: false }));
}

function itemOf(
  { index }: Transfer,
  from: VfsPath,
  requested: VfsPath,
  relative: readonly EntryName[],
  tally: Tally,
): Item {
  return { from, requested, relative, ref: stepRef(index, relative), tally };
}

async function transferItem(work: Transfer, item: Item): Promise<Result<void, DomainError>> {
  const { state } = work;
  const cancelled = state.checkCancelled();
  if (!cancelled.ok) return cancelled;
  const recorded = state.recorded(item.ref);
  if (recorded?.status === "done" || recorded?.status === "skipped") {
    if (recorded.status === "skipped") {
      item.tally.partly = true;
      state.itemsSkipped += 1;
    }
    state.progress.addItems(1);
    return ok();
  }
  const settled = await state.window.settle([item.from, item.requested]);
  if (!settled.ok) return settled;
  const source = await state.stat(item.from);
  let resumeInto: VfsPath | undefined;
  if (recorded !== undefined) {
    const remaining = await remainingOf(state, work.mode, recorded, source);
    if (!remaining.ok) return remaining;
    const ended = await finishResumed(work, item, recorded, source, remaining.value);
    if (ended !== undefined) return ended;
    if (remaining.value.kind === "into") resumeInto = remaining.value.target;
  }
  if (!source.ok) return source;
  if (resumeInto !== undefined) return transferDirectory(work, item, source.value, resumeInto, true);
  const named = await state.names.decide(item.from, item.requested);
  if (!named.ok) return named;
  // The user skipped a name the target cannot store (G45); the scan did not count it.
  if (named.value.action === "skip") return skip(work, item, item.requested, undefined);
  return source.value.kind === "directory"
    ? transferDirectory(work, item, source.value, named.value.to, false)
    : transferLeaf(work, item, source.value, named.value.to);
}

/** Ends a step that an earlier attempt did (almost); `undefined` when the item still has to go. */
async function finishResumed(
  { state, index }: Transfer,
  item: Item,
  started: StartedStep,
  source: Result<Entry, DomainError>,
  remaining: Remaining,
): Promise<Result<void, DomainError> | undefined> {
  const { target } = started;
  if (remaining.kind === "done") {
    const { seq } = state.startStep(item.ref, item.from);
    const bytes = started.intent.source.size ?? 0;
    if (source.ok) state.progress.addBytes(bytes);
    state.finishStep(seq, index, item.ref, "done", { source: item.from, target }, bytes);
    state.progress.addItems(1);
    return ok();
  }
  if (remaining.kind !== "removeSource" || !source.ok) return undefined;
  const entry = source.value;
  return state.window.add({
    operationIndex: index,
    ref: item.ref,
    source: entry,
    target,
    // The copy is the step's own, not something it would replace.
    replaced: undefined,
    tally: item.tally,
    run: async () => {
      state.progress.addBytes(entry.size ?? 0);
      return ok("copied");
    },
    finish: () => removeCopiedSource(state, entry, target),
  });
}

/** Records an item that stays where it is. `size` is what the scan counted for it. */
function skip(
  { state, index }: Transfer,
  item: Item,
  target: VfsPath,
  counted: Entry | undefined,
): Result<void, DomainError> {
  const { seq } = state.startStep(item.ref, item.from);
  state.finishStep(seq, index, item.ref, "skipped", { source: item.from, target });
  if (counted !== undefined) {
    state.progress.addItems(1);
    state.progress.addBytes(counted.size ?? 0);
  }
  item.tally.partly = true;
  return ok();
}

/** A file, a link or another item without contents: decided here, done by the window. */
async function transferLeaf(
  work: Transfer,
  item: Item,
  entry: Entry,
  to: VfsPath,
): Promise<Result<void, DomainError>> {
  const { state, index, mode } = work;
  const rename = mode === "move" && (await state.input.roots.sameDevice(item.from, to));
  // An item that cannot be made at the target is skipped with a warning; nobody is asked about it.
  const decision: Result<TargetDecision, DomainError> =
    rename || canCopy(state, entry, to)
      ? await state.conflicts.decide(entry, to, mode)
      : ok({ action: "write", to, overwrite: false });
  if (!decision.ok) return decision;
  if (decision.value.action === "skip") return skip(work, item, to, entry);
  const { overwrite, existing } = decision.value;
  const target = { to: decision.value.to, overwrite };
  return state.window.add({
    operationIndex: index,
    ref: item.ref,
    source: entry,
    target: target.to,
    replaced: existing,
    tally: item.tally,
    run: (partial) => takeItem(state, entry, target, partial, rename),
    ...(mode === "move" ? { finish: () => removeCopiedSource(state, entry, target.to) } : {}),
  });
}

/**
 * A folder: renamed as a whole when it can be, otherwise its contents go one by one into the
 * target folder. `resumed` when an earlier attempt already chose and made the target folder `to`.
 */
async function transferDirectory(
  work: Transfer,
  item: Item,
  entry: Entry,
  to: VfsPath,
  resumed: boolean,
): Promise<Result<void, DomainError>> {
  const { state, mode, targetFolders } = work;
  const ran = await state.window.run();
  if (!ran.ok) return ran;
  if (item.relative.length === 0) {
    const folders = await targetFoldersOf(state, mode, entry, to);
    if (!folders.ok) return folders;
    for (const folder of folders.value) targetFolders.add(folder);
  }
  if (entry.identity !== undefined && targetFolders.has(entry.identity)) {
    return err(intoItself(mode, entry, to));
  }
  const decision = await state.conflicts.decide(entry, to, mode);
  if (!decision.ok) return decision;
  if (decision.value.action === "skip") {
    return skip(work, item, to, undefined);
  }
  const { to: target, existing } = decision.value;
  if (mode === "move" && (await state.input.roots.sameDevice(item.from, target))) {
    if (!resumed && (existing === undefined || decision.value.sameItem === true)) {
      const renamed = await renameDirectory(work, item, entry, target);
      if (!renamed.ok) return renamed;
      if (renamed.value) return ok();
    }
    const counted = await countContents(work, item, entry);
    if (!counted.ok) return counted;
  }
  if (existing === undefined) {
    // Only a name of its own has to be found again; the asked one is found by asking again.
    if (!target.equals(item.requested)) await state.intend([stepOf(work, item, entry, target)]);
    const provider = state.provider(target);
    const made = provider.ok ? await provider.value.mkdir(target) : provider;
    if (!made.ok) return made;
  } else if (existing.identity !== undefined) {
    targetFolders.add(existing.identity);
  }
  return transferContents(work, item, entry, target);
}

async function transferContents(
  work: Transfer,
  item: Item,
  entry: Entry,
  target: VfsPath,
): Promise<Result<void, DomainError>> {
  const { state, index, mode } = work;
  const children = await state.list(entry.path);
  if (!children.ok) return children;
  const tally: Tally = { partly: false };
  for (const child of children.value) {
    const relative = [...item.relative, child.name];
    const moved = await transferItem(
      work,
      itemOf(work, child.path, target.child(child.name), relative, tally),
    );
    if (!moved.ok) return moved;
  }
  const ran = await state.window.run();
  if (!ran.ok) return ran;
  state.progress.addItems(1);
  if (tally.partly) {
    item.tally.partly = true;
    return ok();
  }
  const whole = item.relative.length === 0;
  if (mode === "move") {
    // The folder of a whole operation is not found again by listing one above it.
    if (whole) {
      const step = stepOf(work, item, entry, target);
      await state.intend([{ ...step, intent: { ...step.intent, emptied: true } }]);
      const cancelled = state.checkCancelled();
      if (!cancelled.ok) return cancelled;
    }
    const provider = state.provider(entry.path);
    const removed = provider.ok ? await provider.value.remove(entry.path, { recursive: false }) : provider;
    if (!removed.ok) return removed;
  }
  if (whole) {
    const { seq } = state.startStep(item.ref, item.from);
    state.finishStep(seq, index, item.ref, "done", { source: item.from, target });
  }
  return ok();
}

/** One rename of the whole folder; false when it must be walked instead (another device or mount). */
async function renameDirectory(
  work: Transfer,
  item: Item,
  entry: Entry,
  to: VfsPath,
): Promise<Result<boolean, DomainError>> {
  const { state, index } = work;
  await state.intend([stepOf(work, item, entry, to)]);
  const cancelled = state.checkCancelled();
  if (!cancelled.ok) return cancelled;
  const { seq } = state.startStep(item.ref, item.from);
  const paths = { source: item.from, target: to };
  const renamed = await renameTo(state, item.from, { to, overwrite: false });
  if (!renamed.ok) {
    if (renamed.error.code === "UNSUPPORTED") return ok(false);
    state.failStep(seq, index, item.ref, renamed.error, paths);
    return renamed;
  }
  state.finishStep(seq, index, item.ref, "done", paths);
  state.progress.addItems(1);
  return ok(true);
}

/** Work found only now: the contents of a folder that was counted as a single rename. */
async function countContents(
  { state, index, mode, targetFolders }: Transfer,
  item: Item,
  entry: Entry,
): Promise<Result<void, DomainError>> {
  const totals = { items: 0, bytes: 0 };
  const scanned = await scanTree(
    state,
    { index, mode, totals, bytes: true, targetFolders },
    entry.path,
    undefined,
    item.relative,
  );
  if (!scanned.ok) return scanned;
  state.progress.addTotals(totals.items - 1, totals.bytes);
  return ok();
}

function stepOf({ index }: Transfer, item: Item, source: Entry, target: VfsPath): IntendedStep {
  return {
    operationIndex: index,
    ref: item.ref,
    source: item.from,
    target,
    intent: { source: itemMark(source) },
  };
}
