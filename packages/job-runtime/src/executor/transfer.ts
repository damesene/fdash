import { type DomainError, type Entry, err, ok, type Result, type VfsPath } from "@fdash-app/domain";
import type { TargetDecision } from "./conflict-resolver.ts";
import type { ExecutionState } from "./execution-state.ts";
import { removeCopiedSource } from "./file-copy.ts";
import { finishResumed } from "./finish-resumed.ts";
import { intoItself, type TransferMode, targetFoldersOf } from "./into-itself.ts";
import { afterItsItems, canCopy, mayHoldItems, renameTo, takeItem } from "./item-steps.ts";
import { remainingOf } from "./resumed-step.ts";
import { scanIntoTarget, scanTree } from "./scanner.ts";
import type { Tally } from "./step-window.ts";
import { type Item, itemOf, skip, stepOf, type Transfer } from "./transfer-item.ts";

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
  try {
    return await transferItem(work, itemOf(work, from, to, [], { partly: false }));
  } finally {
    await work.marker?.remove();
  }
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
  const settled = await state.window.settle([
    item.from,
    ...(recorded === undefined ? [] : [recorded.target]),
  ]);
  if (!settled.ok) return settled;
  const found = await state.stat(item.from);
  const goes = work.mode === "move" && item.relative.length === 0;
  const later = goes ? await afterItsItems(state, found) : ok(found);
  if (!later.ok) return later;
  const source = later.value;
  let resumeInto: VfsPath | undefined;
  if (recorded !== undefined) {
    const remaining = await remainingOf(state, recorded, source);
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
  if (named.value.action === "skip") return skip(work, item, item.requested, undefined, "skipped");
  if (source.value.kind === "directory") {
    return transferDirectory(work, item, source.value, named.value.to, false);
  }
  const free = await state.window.settle([named.value.to]);
  return free.ok ? transferLeaf(work, item, source.value, named.value.to) : free;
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
  if (decision.value.action === "skip") return skip(work, item, to, entry, decision.value.end);
  const { overwrite, existing } = decision.value;
  const target = { to: decision.value.to, asked: to, overwrite };
  // The items of a folder being walked are named through it, never through a link in it.
  const alone =
    item.relative.length === 0 && (mayHoldItems(entry) || (existing !== undefined && mayHoldItems(existing)));
  const before = alone ? await state.window.run() : ok();
  if (!before.ok) return before;
  const added = await state.window.add({
    operationIndex: index,
    ref: item.ref,
    source: entry,
    target: target.to,
    replaced: existing,
    tally: item.tally,
    run: (partial, amend) => takeItem(state, entry, target, partial, rename, amend),
    ...(mode === "move" ? { finish: () => removeCopiedSource(state, entry, target.to) } : {}),
  });
  return added.ok && alone ? state.window.run() : added;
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
  const { state, index, mode, targetFolders } = work;
  const ran = await state.window.run();
  if (!ran.ok) return ran;
  if (item.relative.length === 0) {
    const folders = await targetFoldersOf(state, mode, entry, to);
    if (!folders.ok) return folders;
    for (const folder of folders.value) targetFolders.add(folder);
  }
  const marked = (await work.marker?.isIn(entry.path, item.relative)) ?? ok(false);
  if (!marked.ok) return marked;
  if (marked.value || (entry.identity !== undefined && targetFolders.has(entry.identity))) {
    return err(intoItself(mode, entry, to));
  }
  const decision = await state.conflicts.decide(entry, to, mode);
  if (!decision.ok) return decision;
  if (decision.value.action === "skip") {
    return skip(work, item, to, undefined, decision.value.end);
  }
  const { to: target, existing } = decision.value;
  if (mode === "move" && (await state.input.roots.sameDevice(item.from, target))) {
    if (!resumed && (existing === undefined || decision.value.sameItem === true)) {
      const renamed = await renameDirectory(work, item, entry, target);
      if (!renamed.ok) return renamed;
      if (renamed.value) return ok();
    }
    const counted = await countContents(work, item, entry, target);
    if (!counted.ok) return counted;
  } else if (item.relative.length === 0 && state.unmarked.has(index)) {
    const totals = { items: 0, bytes: 0 };
    const checked = await scanIntoTarget(state, { index, mode, totals, bytes: false }, entry.path, target);
    if (!checked.ok) return checked;
  }
  if (existing === undefined) {
    // Only a name of its own has to be found again; the asked one is found by asking again.
    if (!target.equals(item.requested)) await state.intend([stepOf(work, item, entry, target)]);
    const cancelled = state.checkCancelled();
    if (!cancelled.ok) return cancelled;
    const provider = state.provider(target);
    const made = provider.ok ? await provider.value.mkdir(target) : provider;
    if (!made.ok) return made;
  } else if (existing.identity !== undefined) {
    targetFolders.add(existing.identity);
  }
  if (item.relative.length === 0) {
    const other = await markTarget(work, item, entry, target);
    if (!other.ok) {
      const provider = state.provider(target);
      if (existing === undefined && provider.ok) await provider.value.remove(target, { recursive: false });
      return other;
    }
  }
  return transferContents(work, item, entry, target);
}

/** Marks the target folder for the time its contents come, and refuses it when it is the source. */
async function markTarget(
  work: Transfer,
  item: Item,
  entry: Entry,
  target: VfsPath,
): Promise<Result<void, DomainError>> {
  if (item.from.mount !== undefined) return ok();
  const marked = await work.state.markers.mark({
    operationIndex: work.index,
    folder: target,
    mergedFrom: item.from,
  });
  if (!marked.ok) return marked;
  work.marker = marked.value;
  const same = await marked.value.isIn(entry.path, item.relative);
  if (same.ok && !same.value) return ok();
  await marked.value.remove();
  return same.ok ? err(intoItself(work.mode, entry, target)) : same;
}

async function transferContents(
  work: Transfer,
  item: Item,
  entry: Entry,
  target: VfsPath,
): Promise<Result<void, DomainError>> {
  const { state, mode } = work;
  const children = await state.list(entry.path);
  if (!children.ok) return children;
  const tally: Tally = { partly: false };
  for (const child of children.value) {
    if (state.markers.isMarker(child.name)) continue;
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
  const whole = item.relative.length === 0;
  // Before the operation counts as ended: until then the server knows which temporary file stands.
  const unproven = mode === "move" ? work.marker?.refusal() : undefined;
  if (whole) await work.marker?.remove();
  if (tally.partly) {
    item.tally.partly = true;
    // Ended all the same: a later operation may take the folder with what stayed in it.
    if (whole) endWhole(work, item, target);
    return ok();
  }
  // No folder took the marker, so nothing shows that this one is not the target under another path.
  if (unproven !== undefined) return err(unproven);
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
  if (whole) endWhole(work, item, target);
  return ok();
}

/** Records that all of an operation on a folder was done, so a continued job need not find it again. */
function endWhole({ state, index }: Transfer, item: Item, target: VfsPath): void {
  const { seq } = state.startStep(item.ref, item.from);
  state.finishStep(seq, index, item.ref, "done", { source: item.from, target });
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
  target: VfsPath,
): Promise<Result<void, DomainError>> {
  const totals = { items: 0, bytes: 0 };
  const tree = { index, mode, totals, bytes: true, targetFolders };
  const scanned =
    item.relative.length === 0
      ? await scanIntoTarget(state, tree, entry.path, target)
      : await scanTree(state, tree, entry.path, undefined, item.relative);
  if (!scanned.ok) return scanned;
  state.progress.addTotals(totals.items - 1, totals.bytes);
  return ok();
}
