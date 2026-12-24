import {
  type DomainError,
  type Entry,
  type EntryName,
  err,
  ok,
  operationTargets,
  type Result,
  stepRef,
  type VfsPath,
} from "@fdash-app/domain";
import type { ExecutionState } from "./execution-state.ts";
import type { FolderMarker } from "./folder-markers.ts";
import { intoItself, type TargetFolders, type TransferMode, targetFoldersOf } from "./into-itself.ts";

interface Totals {
  items: number;
  bytes: number;
}

export interface PlanTotals extends Totals {
  /** Bytes each target root receives from copies and cross-device moves, for the free-space check. */
  readonly incoming: Map<string, { readonly target: VfsPath; bytes: number }>;
}

/**
 * The scan phase (brief 7.5): totals of all operations not completed in an earlier attempt, so
 * progress is meaningful. Cancellable between items. A same-device move counts as one item; if it
 * has to merge into an existing folder, the work found then is added to the totals.
 *
 * It also checks every name the plan would write against the target root's name rules (G45),
 * before any byte is written: an item of a copy or move whose name the root refuses is asked about
 * (`invalidName`; a skipped folder is not scanned further), a name the plan gives itself fails the
 * job with `INVALID_NAME`. A folder that would go into itself fails it with `CYCLE`. Items an earlier
 * attempt recorded count without their bytes and are not asked about again.
 */
export async function scanPlan(state: ExecutionState): Promise<Result<PlanTotals, DomainError>> {
  const totals: PlanTotals = { items: 0, bytes: 0, incoming: new Map() };
  const incoming = (target: VfsPath, before: number) => {
    const entry = totals.incoming.get(target.rootKey) ?? { target, bytes: 0 };
    entry.bytes += totals.bytes - before;
    totals.incoming.set(target.rootKey, entry);
  };
  const { plan, roots } = state.input;
  for (const [index, operation] of plan.operations.entries()) {
    const recorded = state.recorded(stepRef(index, []))?.status;
    if (recorded === "done" || recorded === "skipped") continue;
    switch (operation.type) {
      case "copy":
      case "move": {
        const { type: mode, from, to } = operation;
        const targetFolders = await checkTarget(state, mode, from, to);
        if (!targetFolders.ok) return targetFolders;
        if (mode === "move" && (await roots.sameDevice(from, to))) {
          const named =
            recorded === undefined ? await state.names.decide(from, to) : ok({ action: "write" as const });
          if (!named.ok) return named;
          if (named.value.action === "write") totals.items += 1;
          break;
        }
        const before = totals.bytes;
        const tree = { index, mode, totals, bytes: true, targetFolders: targetFolders.value };
        const source = await state.stat(from);
        const scanned =
          source.ok && source.value.kind === "directory"
            ? await scanIntoTarget(state, tree, from, to, to)
            : await scanTree(state, tree, from, to);
        if (!scanned.ok) return scanned;
        incoming(to, before);
        break;
      }
      case "delete": {
        const scanned = await scanTree(state, { index, totals, bytes: false }, operation.path);
        if (!scanned.ok) return scanned;
        break;
      }
      case "writeFile":
      case "mkdir":
      case "rename":
      case "pluginOperation": {
        for (const target of operationTargets(operation)) {
          const named = state.names.check(target);
          if (!named.ok) return named;
        }
        totals.items += 1;
        if (operation.type === "writeFile") totals.bytes += operation.content.byteLength;
        break;
      }
    }
  }
  return ok(totals);
}

/** Refuses a folder that goes into itself before anything changes; a missing source is left alone. */
async function checkTarget(
  state: ExecutionState,
  mode: TransferMode,
  from: VfsPath,
  to: VfsPath,
): Promise<Result<TargetFolders, DomainError>> {
  const source = await state.stat(from);
  if (!source.ok) return ok(new Set());
  const folders = await targetFoldersOf(state, mode, source.value, to);
  if (!folders.ok || source.value.kind !== "directory") return folders;
  const existing = await state.stat(to);
  if (existing.ok && existing.value.identity !== undefined) folders.value.add(existing.value.identity);
  return folders;
}

/** What a tree is scanned for. */
interface TreeScan {
  readonly index: number;
  readonly totals: Totals;
  /** Whether file bytes count. */
  readonly bytes: boolean;
  /** For a copy or move: a folder of the tree that is one of `targetFolders` is refused. */
  readonly mode?: TransferMode;
  readonly targetFolders?: TargetFolders;
  /** Marks the folder written into: a folder of the tree that holds it is refused too. */
  readonly marker?: FolderMarker;
}

/**
 * Scans the source folder of a whole operation with its target marked: the existing target folder
 * or, before it is made, its parent. So a folder that would take in its own copy is refused before
 * anything is made, also when nothing but the marker shows it. Where the parent takes no marker (an
 * earlier operation makes it), the operation scans again when it runs
 * (`ExecutionState.unmarked`). `to`: see {@link scanTree}.
 */
export async function scanIntoTarget(
  state: ExecutionState,
  tree: TreeScan & { readonly mode: TransferMode },
  path: VfsPath,
  target: VfsPath,
  to?: VfsPath,
): Promise<Result<void, DomainError>> {
  const existing = await state.stat(target);
  const merged = existing.ok && existing.value.kind === "directory";
  const folder = merged ? target : target.parent();
  const marked =
    folder === undefined || path.mount !== undefined
      ? undefined
      : await state.markers.mark({
          operationIndex: tree.index,
          folder,
          ...(merged ? { mergedFrom: path } : {}),
        });
  if (marked?.ok === false) state.unmarked.add(tree.index);
  if (marked?.ok !== true) return scanTree(state, tree, path, to);
  try {
    return await scanTree(state, { ...tree, marker: marked.value }, path, to);
  } finally {
    await marked.value.remove();
  }
}

/**
 * Adds a tree's items (and their bytes) to the totals; a missing item counts nothing. With `to`,
 * where the tree is written, every name is checked against the target root's rules (G45); an item
 * the user skips is not counted, nor anything below it. `listed`: see {@link lookUp}.
 */
export async function scanTree(
  state: ExecutionState,
  tree: TreeScan,
  path: VfsPath,
  to?: VfsPath,
  relative: readonly EntryName[] = [],
  listed?: Entry,
): Promise<Result<void, DomainError>> {
  const cancelled = state.checkCancelled();
  if (!cancelled.ok) return cancelled;
  const { totals } = tree;
  const recorded = tree.mode === undefined ? undefined : state.recorded(stepRef(tree.index, relative));
  if (recorded?.status === "done" || recorded?.status === "skipped") {
    totals.items += 1;
    return ok();
  }
  const entry = await lookUp(state, path, listed);
  if (!entry.ok) return entry.error.code === "NOT_FOUND" ? ok() : entry;
  if (tree.mode !== undefined && isTargetFolder(entry.value.identity, tree.targetFolders)) {
    return err(intoItself(tree.mode, entry.value, to ?? path));
  }
  let target = to;
  if (recorded !== undefined) {
    target = recorded.target;
  } else if (to !== undefined) {
    const named = await state.names.decide(path, to);
    if (!named.ok) return named;
    if (named.value.action === "skip") return ok();
    target = named.value.to;
  }
  totals.items += 1;
  if (entry.value.kind === "file" && tree.bytes) totals.bytes += entry.value.size ?? 0;
  if (entry.value.kind !== "directory") return ok();
  const marked = (await tree.marker?.isIn(path, relative)) ?? ok(false);
  if (!marked.ok) return marked;
  if (marked.value && tree.mode !== undefined) return err(intoItself(tree.mode, entry.value, to ?? path));
  const listing = await state.list(path);
  if (!listing.ok) return listing;
  for (const child of listing.value) {
    if (state.markers.isMarker(child.name)) continue;
    const below = [...relative, child.name];
    const scanned = await scanTree(state, tree, child.path, target?.child(child.name), below, child);
    if (!scanned.ok) return scanned;
  }
  return ok();
}

/**
 * An item of a folder just listed. Only a folder is looked up again: the listing has no identity, and
 * a folder may have become a link that must not be followed.
 */
export async function lookUp(
  state: ExecutionState,
  path: VfsPath,
  listed: Entry | undefined,
): Promise<Result<Entry, DomainError>> {
  return listed === undefined || listed.kind === "directory" ? state.stat(path) : ok(listed);
}

function isTargetFolder(identity: string | undefined, folders: TargetFolders | undefined): boolean {
  return identity !== undefined && folders?.has(identity) === true;
}
