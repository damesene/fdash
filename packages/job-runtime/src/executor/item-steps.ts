import {
  type DomainError,
  domainError,
  type Entry,
  err,
  ok,
  type Result,
  type VfsPath,
} from "@fdash-app/domain";
import type { ExecutionState } from "./execution-state.ts";
import { copyFile, putInPlace } from "./file-copy.ts";
import type { PlacedTarget } from "./folder-views.ts";
import type { AmendIntent, StepEnd } from "./step-window.ts";
import { makeTemporary } from "./temporary-file.ts";

/**
 * Renames an item, in its root or to another one on the same device. `UNSUPPORTED` when no rename
 * leads there (another device or mount inside a root).
 */
export async function renameTo(
  state: ExecutionState,
  from: VfsPath,
  { to, overwrite }: Pick<PlacedTarget, "to" | "overwrite">,
): Promise<Result<void, DomainError>> {
  if (from.rootKey !== to.rootKey) return state.input.roots.renameAcrossRoots(from, to, { overwrite });
  const provider = state.provider(from);
  return provider.ok ? provider.value.rename(from, to, { overwrite }) : provider;
}

/**
 * Whether the item can be a folder on the way to other items: a link may lead to one. The names of
 * the waiting steps do not tell, because the folder may have another path for them. So such an item
 * goes only after them, and what follows is decided only after it went.
 */
export function mayHoldItems({ kind }: Pick<Entry, "kind">): boolean {
  return kind === "directory" || kind === "symlink";
}

/**
 * The item a whole operation is about to take, once the waiting steps ran if it may hold their files:
 * they change the time of a folder, by which a resumed job may have to know it, so it is looked up
 * again. An error of a waiting step is the outer one.
 */
export async function afterItsItems(
  state: ExecutionState,
  source: Result<Entry, DomainError>,
): Promise<Result<Result<Entry, DomainError>, DomainError>> {
  if (!source.ok || !mayHoldItems(source.value) || !state.window.waiting) return ok(source);
  const ran = await state.window.run();
  return ran.ok ? ok(await state.stat(source.value.path)) : ran;
}

/** Takes one file, link or other item to its target: by a rename when `rename`, else by a copy. */
export async function takeItem(
  state: ExecutionState,
  entry: Entry,
  target: PlacedTarget,
  partial: VfsPath | undefined,
  rename: boolean,
  amend: AmendIntent,
): Promise<Result<StepEnd, DomainError>> {
  if (rename) {
    const renamed = await renameTo(state, entry.path, target);
    if (renamed.ok) return ok("renamed");
    if (renamed.error.code !== "UNSUPPORTED") return renamed;
    state.progress.addTotals(0, entry.size ?? 0);
  }
  if (!canCopy(state, entry, target.to)) {
    state.warn(
      entry.kind === "symlink"
        ? "Skipped a link whose target is outside the target's root"
        : "Skipped an item that is not a file, folder or link",
      entry.path,
    );
    return ok("kept");
  }
  if (partial === undefined) return err(invalidTarget(target.to));
  const copied =
    entry.kind === "file"
      ? await copyFile(state, entry, partial, target, amend)
      : await copyLink(state, entry, partial, target);
  return copied.ok ? ok("copied") : copied;
}

/**
 * Whether a copy of the item can be made at `to`: only of files and links. A symlink is recreated only when the target's root supports links and the link's target lies in
 * that root; otherwise it is skipped with a warning (brief 7.5). A link is never followed.
 */
export function canCopy(state: ExecutionState, entry: Entry, to: VfsPath): boolean {
  if (entry.kind !== "symlink") return entry.kind === "file";
  const provider = state.provider(to);
  return (
    entry.symlink?.target?.rootKey === to.rootKey &&
    provider.ok &&
    provider.value.capabilities().supportsSymlinks
  );
}

/** Through a partial name like a file, so a failure leaves what is at the target as it was. */
async function copyLink(
  state: ExecutionState,
  entry: Entry,
  partial: VfsPath,
  target: PlacedTarget,
): Promise<Result<void, DomainError>> {
  const provider = state.provider(target.to);
  if (!provider.ok) return provider;
  const linkTarget = entry.symlink?.target;
  if (linkTarget === undefined) return err(domainError("NOT_FOUND", "The link leads nowhere"));
  const linked = await makeTemporary(provider.value, partial, () =>
    provider.value.symlink(partial, linkTarget),
  );
  return linked.ok ? putInPlace(state, entry.path, partial, target) : linked;
}

export function invalidTarget(target: VfsPath): DomainError {
  return domainError("VALIDATION_ERROR", "A root cannot be a target", { path: target.toString() });
}
