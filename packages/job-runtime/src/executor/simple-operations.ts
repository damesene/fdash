import {
  type DomainError,
  type Entry,
  type EntryName,
  ok,
  type Result,
  type StepRef,
  stepIntent,
  stepLanded,
  stepRef,
  type VfsPath,
} from "@fdash-app/domain";
import { single } from "./byte-sources.ts";
import type { ExecutionState } from "./execution-state.ts";
import { leaveOther } from "./finish-resumed.ts";
import { afterItsItems, invalidTarget, mayHoldItems, renameTo } from "./item-steps.ts";
import { remainingOf } from "./resumed-step.ts";
import { hasContent } from "./same-contents.ts";
import { lookUp } from "./scanner.ts";
import { makeTemporary } from "./temporary-file.ts";

/** Creates a folder; one that already exists as a folder counts as done (a resumed job). */
export async function makeDirectory(
  state: ExecutionState,
  index: number,
  path: VfsPath,
): Promise<Result<void, DomainError>> {
  const ref = stepRef(index, []);
  const { seq } = state.startStep(ref, path);
  const existing = await state.stat(path);
  if (!(existing.ok && existing.value.kind === "directory")) {
    const provider = state.provider(path);
    const made = provider.ok ? await provider.value.mkdir(path) : provider;
    if (!made.ok) {
      state.failStep(seq, index, ref, made.error, { target: path });
      return made;
    }
  }
  state.finishStep(seq, index, ref, "done", { target: path });
  state.progress.addItems(1);
  return ok();
}

/**
 * Renames an item in place; to another case of its own name is no conflict. A source that is gone
 * counts as done only when an earlier attempt recorded this rename and its item is found under the
 * new name (`remainingOf`).
 */
export async function renameItem(
  state: ExecutionState,
  index: number,
  path: VfsPath,
  newName: EntryName,
): Promise<Result<void, DomainError>> {
  const ref = stepRef(index, []);
  const parent = path.parent();
  if (parent === undefined) return { ok: false, error: invalidTarget(path) };
  const to = parent.child(newName);
  const settled = await state.window.settle([path, to]);
  if (!settled.ok) return settled;
  const found = await afterItsItems(state, await state.stat(path));
  if (!found.ok) return found;
  const source = found.value;
  const recorded = state.recorded(ref);
  if (recorded?.status === "started") {
    const remaining = await remainingOf(state, recorded, source);
    if (remaining.ok && remaining.value.kind === "done") {
      if (remaining.value.other === true) leaveOther(state, ref, path);
      const { seq } = state.startStep(ref, path);
      state.finishStep(seq, index, ref, "done", { source: path, target: recorded.target });
      state.progress.addItems(1);
      return ok();
    }
  }
  const decision = source.ok ? await state.conflicts.decide(source.value, to, "rename") : source;
  if (!source.ok || !decision.ok) {
    const { seq } = state.startStep(ref, path);
    const failed = source.ok ? decision : source;
    if (!failed.ok) state.failStep(seq, index, ref, failed.error, { source: path, target: to });
    return failed.ok ? ok() : failed;
  }
  if (decision.value.action === "skip") {
    const { seq } = state.startStep(ref, path);
    state.finishStep(seq, index, ref, decision.value.end, { source: path, target: to });
    state.progress.addItems(1);
    return ok();
  }
  const { to: target, overwrite, existing } = decision.value;
  const alone = mayHoldItems(source.value) || (existing !== undefined && mayHoldItems(existing));
  const before = alone ? await state.window.run() : ok();
  if (!before.ok) return before;
  const added = await state.window.add({
    operationIndex: index,
    ref,
    source: source.value,
    target,
    replaced: existing,
    tally: { partly: false },
    run: async () => {
      const renamed = await renameTo(state, path, { to: target, overwrite });
      return renamed.ok ? ok("renamed") : renamed;
    },
  });
  // The paths below a folder change with it, so nothing may be decided about them before.
  return added.ok && alone ? state.window.run() : added;
}

/**
 * Deletes an item and everything below it, one item at a time so it can be cancelled and shows
 * progress; links are removed, never followed. Permanent in v1. A missing item counts as done.
 * One that an earlier step did not take stays (`KeptSources`).
 * `afterOthers`: a step of another kind ran before, and it must be recorded as ended before its
 * result may be deleted (a resumed job would look for it). Answers whether the delete was `recorded`
 * before it began, which stores the reports of the steps before too.
 */
export async function deleteItem(
  state: ExecutionState,
  index: number,
  path: VfsPath,
  afterOthers: boolean,
): Promise<Result<{ readonly recorded: boolean }, DomainError>> {
  const ref = stepRef(index, []);
  // One that is gone already was deleted by an attempt that could not report it.
  if (state.kept.has(path) && !(await isMissing(state, path)) && state.mustKeep(path)) {
    const { seq } = state.startStep(ref, path);
    state.finishStep(seq, index, ref, "kept", { source: path });
    state.progress.addItems(1);
    return ok({ recorded: false });
  }
  const source = afterOthers ? await state.stat(path) : undefined;
  if (source?.ok === true) {
    const intent = stepIntent(source.value, undefined, state.now());
    await state.intend([{ operationIndex: index, ref, source: path, target: path, intent }]);
  }
  const { seq } = state.startStep(ref, path);
  const deleted = await deleteTree(state, path);
  if (!deleted.ok) {
    state.failStep(seq, index, ref, deleted.error, { source: path });
    return deleted;
  }
  state.finishStep(seq, index, ref, "done", { source: path });
  return ok({ recorded: source?.ok === true });
}

async function isMissing(state: ExecutionState, path: VfsPath): Promise<boolean> {
  const found = await state.stat(path);
  return !found.ok && found.error.code === "NOT_FOUND";
}

async function deleteTree(
  state: ExecutionState,
  path: VfsPath,
  listed?: Entry,
): Promise<Result<void, DomainError>> {
  const cancelled = state.checkCancelled();
  if (!cancelled.ok) return cancelled;
  const entry = await lookUp(state, path, listed);
  if (!entry.ok) return entry.error.code === "NOT_FOUND" ? ok() : entry;
  if (entry.value.kind === "directory") {
    const children = await state.list(path);
    if (!children.ok) return children;
    for (const child of children.value) {
      const deleted = await deleteTree(state, child.path, child);
      if (!deleted.ok) return deleted;
    }
  }
  const provider = state.provider(path);
  if (!provider.ok) return provider;
  state.progress.current(path);
  const removed = await provider.value.remove(path, { recursive: false });
  if (!removed.ok && removed.error.code !== "NOT_FOUND") return removed;
  state.progress.addItems(1);
  return ok();
}

/** Writes a small file from the plan (`writeFile`), through a partial file like a copy. */
export async function writeSmallFile(
  state: ExecutionState,
  index: number,
  path: VfsPath,
  content: Uint8Array,
): Promise<Result<void, DomainError>> {
  const ref = stepRef(index, []);
  const recorded = state.recorded(ref);
  if (recorded?.status === "started") {
    const written = await state.stat(recorded.target);
    const same =
      written.ok && stepLanded(recorded.intent, written.value, undefined)
        ? await hasContent(state, written.value, content)
        : ok(false);
    if (!same.ok) return same;
    if (same.value) {
      const { seq } = state.startStep(ref, path);
      return endWrite(state, index, ref, seq, recorded.target, content.byteLength);
    }
  }
  const file: Entry = {
    path,
    name: path.name ?? ("" as EntryName),
    kind: "file",
    size: content.byteLength,
    // Set on the file too, so a resumed job recognises it.
    mtimeMs: Math.floor(state.now()),
    isHidden: false,
  };
  const decision = await state.conflicts.decide(file, path, "content");
  if (!decision.ok) return decision;
  if (decision.value.action === "skip") {
    const { seq } = state.startStep(ref, path);
    state.finishStep(seq, index, ref, decision.value.end, { target: path });
    state.progress.addItems(1);
    return ok();
  }
  const { to: target, overwrite, existing } = decision.value;
  const intent = stepIntent(file, existing, state.now());
  await state.intend([{ operationIndex: index, ref, source: path, target, intent }]);
  const cancelled = state.checkCancelled();
  if (!cancelled.ok) return cancelled;
  const { seq, partial } = state.startStep(ref, path, target);
  const provider = state.provider(target);
  if (!provider.ok) return provider;
  if (partial === undefined) return { ok: false, error: invalidTarget(target) };
  const written = await makeTemporary(provider.value, partial, () =>
    provider.value.write(partial, single(content), {
      overwrite: false,
      signal: state.input.signal,
      mtimeMs: file.mtimeMs,
    }),
  );
  const renamed = written.ok ? await provider.value.rename(partial, target, { overwrite }) : written;
  if (!renamed.ok) {
    await provider.value.remove(partial, { recursive: false });
    state.failStep(seq, index, ref, renamed.error, { target });
    return renamed;
  }
  return endWrite(state, index, ref, seq, target, content.byteLength);
}

function endWrite(
  state: ExecutionState,
  index: number,
  ref: StepRef,
  seq: number,
  target: VfsPath,
  bytes: number,
): Result<void, DomainError> {
  state.finishStep(seq, index, ref, "done", { target }, bytes);
  state.progress.addBytes(bytes);
  state.progress.addItems(1);
  return ok();
}
