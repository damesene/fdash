import {
  type DomainError,
  type Entry,
  type EntryName,
  ok,
  type Result,
  stepRef,
  type VfsPath,
} from "@fdash-app/domain";
import { single } from "./byte-sources.ts";
import type { ExecutionState } from "./execution-state.ts";
import { invalidTarget } from "./transfer.ts";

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
 * Renames an item in place. A source that is gone while the new name exists counts as done (a
 * resumed job); a case-only rename on a case-insensitive root is no conflict.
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
  const { seq } = state.startStep(ref, path);
  const source = await state.stat(path);
  if (!source.ok) {
    const target = await state.stat(to);
    if (source.error.code === "NOT_FOUND" && target.ok) {
      state.finishStep(seq, index, ref, "done", { source: path, target: to });
      state.progress.addItems(1);
      return ok();
    }
    state.failStep(seq, index, ref, source.error, { source: path, target: to });
    return source;
  }
  const provider = state.provider(path);
  if (!provider.ok) return provider;
  const caseOnly =
    !provider.value.capabilities().caseSensitive && path.name?.toLowerCase() === newName.toLowerCase();
  const decision = await state.conflicts.decide(source.value, to, caseOnly);
  if (!decision.ok) {
    state.failStep(seq, index, ref, decision.error, { source: path, target: to });
    return decision;
  }
  if (decision.value.action === "skip") {
    state.finishStep(seq, index, ref, "skipped", { source: path, target: to });
    state.progress.addItems(1);
    return ok();
  }
  const renamed = await provider.value.rename(path, decision.value.to, {
    overwrite: decision.value.overwrite,
  });
  if (!renamed.ok) {
    state.failStep(seq, index, ref, renamed.error, { source: path, target: decision.value.to });
    return renamed;
  }
  state.finishStep(seq, index, ref, "done", { source: path, target: decision.value.to });
  state.progress.addItems(1);
  return ok();
}

/**
 * Deletes an item and everything below it, one item at a time so it can be cancelled and shows
 * progress; links are removed, never followed. Permanent in v1. A missing item counts as done.
 */
export async function deleteItem(
  state: ExecutionState,
  index: number,
  path: VfsPath,
): Promise<Result<void, DomainError>> {
  const ref = stepRef(index, []);
  const { seq } = state.startStep(ref, path);
  const deleted = await deleteTree(state, path);
  if (!deleted.ok) {
    state.failStep(seq, index, ref, deleted.error, { source: path });
    return deleted;
  }
  state.finishStep(seq, index, ref, "done", { source: path });
  return ok();
}

async function deleteTree(state: ExecutionState, path: VfsPath): Promise<Result<void, DomainError>> {
  const cancelled = state.checkCancelled();
  if (!cancelled.ok) return cancelled;
  const entry = await state.stat(path);
  if (!entry.ok) return entry.error.code === "NOT_FOUND" ? ok() : entry;
  if (entry.value.kind === "directory") {
    const children = await state.list(path);
    if (!children.ok) return children;
    for (const child of children.value) {
      const deleted = await deleteTree(state, child.path);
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
  const now = state.input.clock.now();
  const pseudo: Entry = {
    path,
    name: path.name ?? ("" as EntryName),
    kind: "file",
    size: content.byteLength,
    mtimeMs: now,
    isHidden: false,
  };
  const decision = await state.conflicts.decide(pseudo, path);
  if (!decision.ok) return decision;
  if (decision.value.action === "skip") {
    const { seq } = state.startStep(ref, path);
    state.finishStep(seq, index, ref, "skipped", { target: path });
    state.progress.addItems(1);
    return ok();
  }
  const target = decision.value.to;
  const { seq, partial } = state.startStep(ref, path, target);
  const provider = state.provider(target);
  if (!provider.ok) return provider;
  if (partial === undefined) return { ok: false, error: invalidTarget(target) };
  await provider.value.remove(partial, { recursive: false });
  const written = await provider.value.write(partial, single(content), {
    overwrite: false,
    signal: state.input.signal,
  });
  const renamed = written.ok
    ? await provider.value.rename(partial, target, { overwrite: decision.value.overwrite })
    : written;
  if (!renamed.ok) {
    await provider.value.remove(partial, { recursive: false });
    state.failStep(seq, index, ref, renamed.error, { target });
    return renamed;
  }
  state.finishStep(seq, index, ref, "done", { target }, content.byteLength);
  state.progress.addBytes(content.byteLength);
  state.progress.addItems(1);
  return ok();
}
