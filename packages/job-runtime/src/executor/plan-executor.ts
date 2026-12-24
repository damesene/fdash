import {
  type DomainError,
  domainError,
  err,
  type Operation,
  ok,
  type Result,
  stepRef,
} from "@fdash-app/domain";
import { checkDoneSteps } from "./done-steps.ts";
import { ExecutionState } from "./execution-state.ts";
import { runPluginOperation } from "./plugin-operation.ts";
import { type PlanTotals, scanPlan } from "./scanner.ts";
import { deleteItem, makeDirectory, renameItem, writeSmallFile } from "./simple-operations.ts";
import { transfer } from "./transfer.ts";
import type { ExecutionInput, ExecutionOutcome } from "./types.ts";

/**
 * Executes a validated plan inside a worker (brief 7.5): a cancellable scan phase for totals, a
 * free-space check, then every operation in order. The first failing step stops the job; steps
 * completed before stay recorded, so a resumed job continues after them (brief 7.4), once it has seen
 * that their results are still there (`checkDoneSteps`). Every
 * provider call resolves its paths inside their roots again, which is the re-validation before
 * each step.
 */
export async function executePlan(input: ExecutionInput): Promise<ExecutionOutcome> {
  const state = new ExecutionState(input);
  state.progress.flush();
  const run = await runAll(state);
  state.progress.flush();
  const result = {
    ...(state.itemsSkipped === 0 ? {} : { itemsSkipped: state.itemsSkipped }),
    ...(state.warnings.length === 0 ? {} : { warnings: state.warnings }),
  };
  if (run.ok) return { status: "succeeded", result };
  return run.error.code === "CANCELLED"
    ? { status: "cancelled", result }
    : { status: "failed", result, error: run.error };
}

/** Operations that prepare their steps for the window; every other one waits for those before. */
const GROUPED: ReadonlySet<Operation["type"]> = new Set(["copy", "move", "rename"]);

async function runAll(state: ExecutionState): Promise<Result<void, DomainError>> {
  const unsupported = state.input.plan.operations.find((operation) => operation.type === "pluginOperation");
  if (unsupported !== undefined && state.input.plugins === undefined) {
    return err(domainError("UNSUPPORTED", "This worker cannot run plugin operations"));
  }
  const checked = state.input.continues ? await checkDoneSteps(state) : ok();
  if (!checked.ok) return checked;
  const totals = await scanPlan(state);
  if (!totals.ok) return totals;
  const space = await checkFreeSpace(state, totals.value);
  if (!space.ok) return space;
  state.progress.startWorking(totals.value.items, totals.value.bytes);
  const ran = await runOperations(state);
  // The files prepared before a failing operation come before it, so they are done first.
  const rest = await state.window.run();
  return rest.ok ? ran : rest;
}

async function runOperations(state: ExecutionState): Promise<Result<void, DomainError>> {
  /** Steps ended whose report may not be stored yet. */
  let changed = false;
  for (const [index, operation] of state.input.plan.operations.entries()) {
    const recorded = state.recorded(stepRef(index, []))?.status;
    if (recorded === "skipped") state.itemsSkipped += 1;
    if (recorded === "done" || recorded === "skipped") continue;
    const cancelled = state.checkCancelled();
    if (!cancelled.ok) return cancelled;
    if (!GROUPED.has(operation.type)) {
      const before = await state.window.run();
      if (!before.ok) return before;
    }
    if (operation.type === "delete") {
      const deleted = await deleteItem(state, index, operation.path, changed);
      if (!deleted.ok) return deleted;
      // Recording it stored what the steps before reported.
      if (deleted.value.recorded) changed = false;
      continue;
    }
    const done = await runOperation(state, index, operation);
    if (!done.ok) return done;
    changed = true;
  }
  return ok();
}

function runOperation(
  state: ExecutionState,
  index: number,
  operation: Exclude<Operation, { type: "delete" }>,
): Promise<Result<void, DomainError>> {
  switch (operation.type) {
    case "copy":
    case "move":
      return transfer(state, index, operation.type, operation.from, operation.to);
    case "mkdir":
      return makeDirectory(state, index, operation.path);
    case "rename":
      return renameItem(state, index, operation.path, operation.newName);
    case "writeFile":
      return writeSmallFile(state, index, operation.path, operation.content);
    case "pluginOperation":
      return runPluginOperation(state, index, operation);
  }
}

/**
 * Fails early with `NO_SPACE` when the bytes to copy into a root exceed its free space (brief 7.5),
 * for copies and for moves across devices, when the provider can tell.
 */
async function checkFreeSpace(state: ExecutionState, totals: PlanTotals): Promise<Result<void, DomainError>> {
  for (const { target, bytes } of totals.incoming.values()) {
    const provider = state.provider(target);
    if (!provider.ok) return provider;
    const free = await provider.value.freeSpace();
    if (!free.ok) return free;
    if (free.value !== undefined && free.value < bytes) {
      return err(
        domainError("NO_SPACE", "Not enough free space in the target", {
          path: target.toString(),
          neededBytes: bytes,
          freeBytes: free.value,
        }),
      );
    }
  }
  return ok();
}
