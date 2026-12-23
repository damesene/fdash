import {
  type DomainError,
  ok,
  operationTargets,
  type Result,
  stepRef,
  type VfsPath,
} from "@fdash-app/domain";
import type { ExecutionState } from "./execution-state.ts";

export interface Totals {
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
 * job with `INVALID_NAME`.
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
    if (state.isCompleted(stepRef(index, []))) continue;
    switch (operation.type) {
      case "copy": {
        const before = totals.bytes;
        const scanned = await scanTree(state, operation.from, totals, true, operation.to);
        if (!scanned.ok) return scanned;
        incoming(operation.to, before);
        break;
      }
      case "move": {
        if (await roots.sameDevice(operation.from, operation.to)) {
          const named = await state.names.decide(operation.from, operation.to);
          if (!named.ok) return named;
          if (named.value.action === "write") totals.items += 1;
        } else {
          const before = totals.bytes;
          const scanned = await scanTree(state, operation.from, totals, true, operation.to);
          if (!scanned.ok) return scanned;
          incoming(operation.to, before);
        }
        break;
      }
      case "delete": {
        const scanned = await scanTree(state, operation.path, totals, false);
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

/**
 * Adds a tree's items (and file bytes when `bytes`) to `totals`; a missing item counts nothing.
 * With `to`, where the tree is written, every name is checked against the target root's rules
 * (G45); an item the user skips is not counted, nor anything below it.
 */
export async function scanTree(
  state: ExecutionState,
  path: VfsPath,
  totals: Totals,
  bytes: boolean,
  to?: VfsPath,
): Promise<Result<void, DomainError>> {
  const cancelled = state.checkCancelled();
  if (!cancelled.ok) return cancelled;
  const entry = await state.stat(path);
  if (!entry.ok) return entry.error.code === "NOT_FOUND" ? ok() : entry;
  let target = to;
  if (to !== undefined) {
    const named = await state.names.decide(path, to);
    if (!named.ok) return named;
    if (named.value.action === "skip") return ok();
    target = named.value.to;
  }
  totals.items += 1;
  if (entry.value.kind === "file" && bytes) totals.bytes += entry.value.size ?? 0;
  if (entry.value.kind !== "directory") return ok();
  const listing = await state.list(path);
  if (!listing.ok) return listing;
  for (const child of listing.value) {
    const scanned = await scanTree(state, child.path, totals, bytes, target?.child(child.name));
    if (!scanned.ok) return scanned;
  }
  return ok();
}
