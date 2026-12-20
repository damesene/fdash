import {
  type DomainError,
  domainError,
  type Entry,
  type EntryName,
  err,
  ok,
  type Result,
  type StepRef,
  stepRef,
  type VfsPath,
} from "@fdash/domain";
import { counted, sha256 } from "./byte-sources.ts";
import type { ExecutionState } from "./execution-state.ts";
import { scanTree } from "./scanner.ts";

type Mode = "copy" | "move";

/** What became of an item: moved or copied, or (partly) left in place. */
type Moved = "all" | "partly";

/**
 * Copy or move of one operation (brief 7.5): folders are walked depth first and merged into
 * existing folders, files go through a partial file renamed into place, symlinks are recreated only
 * when their target stays in the target's root. A move on one device is a single rename; across
 * devices it is copy, verify, delete, file by file, so a cancelled or crashed move never loses a file.
 */
export async function transfer(
  state: ExecutionState,
  operationIndex: number,
  mode: Mode,
  from: VfsPath,
  to: VfsPath,
): Promise<Result<void, DomainError>> {
  const moved = await transferItem(state, operationIndex, mode, from, to, []);
  return moved.ok ? ok() : moved;
}

async function transferItem(
  state: ExecutionState,
  index: number,
  mode: Mode,
  from: VfsPath,
  to: VfsPath,
  relative: readonly EntryName[],
): Promise<Result<Moved, DomainError>> {
  const cancelled = state.checkCancelled();
  if (!cancelled.ok) return cancelled;
  const ref = stepRef(index, relative);
  if (state.isCompleted(ref)) {
    state.progress.addItems(1);
    return ok("all");
  }
  const entry = await state.stat(from);
  if (!entry.ok) return entry;
  if (mode === "move" && (await state.input.roots.sameDevice(from, to))) {
    const renamed = await tryRename(state, index, ref, entry.value, to);
    if (!renamed.ok) return renamed;
    if (renamed.value !== "notRenamed") return ok(renamed.value === "skipped" ? "partly" : "all");
  }
  switch (entry.value.kind) {
    case "directory":
      return transferDirectory(state, index, mode, entry.value, to, relative);
    case "file":
      return transferFile(state, index, ref, mode, entry.value, to);
    case "symlink":
      return transferLink(state, index, ref, mode, entry.value, to);
    case "other": {
      const { seq } = state.startStep(ref, from);
      state.warn("Skipped an item that is not a file, folder or link", from);
      state.finishStep(seq, index, ref, "skipped", { source: from });
      state.progress.addItems(1);
      return ok("partly");
    }
  }
}

/**
 * A move on one device: one rename of the whole item when the target is free or may be replaced.
 * `notRenamed` when it must be walked instead (merging into an existing folder, or the rename
 * crossed a device inside a root).
 */
async function tryRename(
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
    const totals = { items: 0, bytes: 0 };
    const scanned = await scanTree(state, entry.path, totals, true);
    if (!scanned.ok) return scanned;
    state.progress.addTotals(totals.items - 1, totals.bytes);
    return ok("notRenamed");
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
      const totals = { items: 0, bytes: 0 };
      const scanned = await scanTree(state, entry.path, totals, true);
      if (!scanned.ok) return scanned;
      state.progress.addTotals(totals.items - 1, totals.bytes);
      return ok("notRenamed");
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

async function transferDirectory(
  state: ExecutionState,
  index: number,
  mode: Mode,
  entry: Entry,
  to: VfsPath,
  relative: readonly EntryName[],
): Promise<Result<Moved, DomainError>> {
  const decision = await state.conflicts.decide(entry, to);
  if (!decision.ok) return decision;
  const ref = stepRef(index, relative);
  if (decision.value.action === "skip") {
    const { seq } = state.startStep(ref, entry.path);
    state.finishStep(seq, index, ref, "skipped", { source: entry.path, target: to });
    return ok("partly");
  }
  const target = decision.value.to;
  if (decision.value.existing === undefined) {
    const provider = state.provider(target);
    if (!provider.ok) return provider;
    const made = await provider.value.mkdir(target);
    if (!made.ok) return made;
  }
  const children = await state.list(entry.path);
  if (!children.ok) return children;
  let all = true;
  for (const child of children.value) {
    const moved = await transferItem(state, index, mode, child.path, target.child(child.name), [
      ...relative,
      child.name,
    ]);
    if (!moved.ok) return moved;
    if (moved.value === "partly") all = false;
  }
  state.progress.addItems(1);
  if (mode === "move" && all) {
    const provider = state.provider(entry.path);
    if (!provider.ok) return provider;
    const removed = await provider.value.remove(entry.path, { recursive: false });
    if (!removed.ok) return removed;
  }
  return ok(all ? "all" : "partly");
}

async function transferFile(
  state: ExecutionState,
  index: number,
  ref: StepRef,
  mode: Mode,
  entry: Entry,
  to: VfsPath,
): Promise<Result<Moved, DomainError>> {
  const decision = await state.conflicts.decide(entry, to);
  if (!decision.ok) return decision;
  const size = entry.size ?? 0;
  if (decision.value.action === "skip") {
    const { seq } = state.startStep(ref, entry.path);
    state.finishStep(seq, index, ref, "skipped", { source: entry.path, target: to });
    state.progress.addItems(1);
    state.progress.addBytes(size);
    return ok("partly");
  }
  const target = decision.value.to;
  const { seq, partial } = state.startStep(ref, entry.path, target);
  const copied = await copyFile(state, entry, partial, target, decision.value.overwrite);
  if (copied.ok && mode === "move") {
    const verified = await verify(state, entry, target);
    if (!verified.ok) {
      state.failStep(seq, index, ref, verified.error, { source: entry.path, target });
      return verified;
    }
    const provider = state.provider(entry.path);
    const removed = provider.ok ? await provider.value.remove(entry.path, { recursive: false }) : provider;
    if (!removed.ok) {
      state.failStep(seq, index, ref, removed.error, { source: entry.path, target });
      return removed;
    }
  }
  if (!copied.ok) {
    state.failStep(seq, index, ref, copied.error, { source: entry.path, target });
    return copied;
  }
  state.finishStep(seq, index, ref, "done", { source: entry.path, target }, size);
  state.progress.addItems(1);
  return ok("all");
}

/** Streams `entry` into `partial`, then renames it to `target`; on failure the partial is removed. */
async function copyFile(
  state: ExecutionState,
  entry: Entry,
  partial: VfsPath | undefined,
  target: VfsPath,
  overwrite: boolean,
): Promise<Result<void, DomainError>> {
  if (partial === undefined) return err(invalidTarget(target));
  const source = state.provider(entry.path);
  if (!source.ok) return source;
  const destination = state.provider(target);
  if (!destination.ok) return destination;
  // A partial file of the same name may survive from a killed earlier attempt.
  await destination.value.remove(partial, { recursive: false });
  const data = await source.value.read(entry.path);
  if (!data.ok) return data;
  const written = await destination.value.write(
    partial,
    counted(data.value, state.input.signal, (bytes) => state.progress.addBytes(bytes)),
    {
      overwrite: false,
      signal: state.input.signal,
      mtimeMs: entry.mtimeMs,
      ...(entry.mode === undefined ? {} : { mode: entry.mode }),
    },
  );
  if (!written.ok) return written;
  const renamed = await destination.value.rename(partial, target, { overwrite });
  if (!renamed.ok) {
    await destination.value.remove(partial, { recursive: false });
    return renamed;
  }
  return ok();
}

/** Before a cross-device move deletes its source: same size, and same checksum when configured. */
async function verify(
  state: ExecutionState,
  entry: Entry,
  target: VfsPath,
): Promise<Result<void, DomainError>> {
  const copy = await state.stat(target);
  if (!copy.ok) return copy;
  const mismatch = err(
    domainError("IO_ERROR", "The copy differs from the source; the source was kept", {
      path: target.toString(),
      reason: "verifyFailed",
    }),
  );
  if (copy.value.size !== entry.size) return mismatch;
  if (!state.input.verifyChecksum) return ok();
  const hashes: string[] = [];
  for (const path of [entry.path, target]) {
    const provider = state.provider(path);
    if (!provider.ok) return provider;
    const data = await provider.value.read(path);
    if (!data.ok) return data;
    const hash = await sha256(data.value, state.input.signal);
    if (!hash.ok) return hash;
    hashes.push(hash.value);
  }
  return hashes[0] === hashes[1] ? ok() : mismatch;
}

/**
 * A symlink is recreated only when the target's root supports links and the link's target lies in
 * that root; otherwise it is skipped with a warning (brief 7.5). A link is never followed.
 */
async function transferLink(
  state: ExecutionState,
  index: number,
  ref: StepRef,
  mode: Mode,
  entry: Entry,
  to: VfsPath,
): Promise<Result<Moved, DomainError>> {
  const { seq } = state.startStep(ref, entry.path);
  const linkTarget = entry.symlink?.target;
  const provider = state.provider(to);
  if (!provider.ok) return provider;
  if (
    linkTarget === undefined ||
    linkTarget.rootKey !== to.rootKey ||
    !provider.value.capabilities().supportsSymlinks
  ) {
    state.warn("Skipped a link whose target is outside the target's root", entry.path);
    state.finishStep(seq, index, ref, "skipped", { source: entry.path, target: to });
    state.progress.addItems(1);
    return ok("partly");
  }
  const decision = await state.conflicts.decide(entry, to);
  if (!decision.ok) return decision;
  if (decision.value.action === "skip") {
    state.finishStep(seq, index, ref, "skipped", { source: entry.path, target: to });
    state.progress.addItems(1);
    return ok("partly");
  }
  const target = decision.value.to;
  if (decision.value.overwrite) {
    const removed = await provider.value.remove(target, { recursive: false });
    if (!removed.ok) return removed;
  }
  const linked = await provider.value.symlink(target, linkTarget);
  if (!linked.ok) {
    state.failStep(seq, index, ref, linked.error, { source: entry.path, target });
    return linked;
  }
  if (mode === "move") {
    const source = state.provider(entry.path);
    const removed = source.ok ? await source.value.remove(entry.path, { recursive: false }) : source;
    if (!removed.ok) return removed;
  }
  state.finishStep(seq, index, ref, "done", { source: entry.path, target });
  state.progress.addItems(1);
  return ok("all");
}

export function invalidTarget(target: VfsPath): DomainError {
  return domainError("VALIDATION_ERROR", "A root cannot be a target", { path: target.toString() });
}
