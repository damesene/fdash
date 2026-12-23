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
import { copyFile } from "./file-copy.ts";
import type { StepEnd } from "./step-window.ts";

/** Where one file or link goes, as decided. */
export interface ItemTarget {
  readonly to: VfsPath;
  readonly overwrite: boolean;
}

/**
 * Renames an item, in its root or to another one on the same device. `UNSUPPORTED` when no rename
 * leads there (another device or mount inside a root).
 */
export async function renameTo(
  state: ExecutionState,
  from: VfsPath,
  { to, overwrite }: ItemTarget,
): Promise<Result<void, DomainError>> {
  if (from.rootKey !== to.rootKey) return state.input.roots.renameAcrossRoots(from, to, { overwrite });
  const provider = state.provider(from);
  return provider.ok ? provider.value.rename(from, to, { overwrite }) : provider;
}

/** Takes one file, link or other item to its target: by a rename when `rename`, else by a copy. */
export async function takeItem(
  state: ExecutionState,
  entry: Entry,
  target: ItemTarget,
  partial: VfsPath | undefined,
  rename: boolean,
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
    return ok("skipped");
  }
  if (partial === undefined) return err(invalidTarget(target.to));
  const copied =
    entry.kind === "file"
      ? await copyFile(state, entry, partial, target.to, target.overwrite)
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
  { to, overwrite }: ItemTarget,
): Promise<Result<void, DomainError>> {
  const provider = state.provider(to);
  if (!provider.ok) return provider;
  const linkTarget = entry.symlink?.target;
  if (linkTarget === undefined) return err(domainError("NOT_FOUND", "The link leads nowhere"));
  await provider.value.remove(partial, { recursive: false });
  const linked = await provider.value.symlink(partial, linkTarget);
  if (!linked.ok) return linked;
  const renamed = await provider.value.rename(partial, to, { overwrite });
  if (!renamed.ok) await provider.value.remove(partial, { recursive: false });
  return renamed;
}

export function invalidTarget(target: VfsPath): DomainError {
  return domainError("VALIDATION_ERROR", "A root cannot be a target", { path: target.toString() });
}
