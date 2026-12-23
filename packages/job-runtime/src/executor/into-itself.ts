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

export type TransferMode = "copy" | "move";

/**
 * Identities (`Entry.identity`) of the folders one operation writes into: its target's parent and
 * every existing folder it merges into. A source folder that is one of them would take in its own
 * copy without end.
 */
export type TargetFolders = Set<string>;

/**
 * Refuses a folder that would be copied or moved into itself, also when links or overlapping roots
 * hide it behind another path (`CYCLE`), and answers the folders the operation writes into. A
 * target parent that does not exist yet (an earlier operation creates it) is checked when the
 * operation runs.
 */
export async function targetFoldersOf(
  state: ExecutionState,
  mode: TransferMode,
  source: Entry,
  to: VfsPath,
): Promise<Result<TargetFolders, DomainError>> {
  const folders: TargetFolders = new Set();
  const parent = to.parent();
  if (source.kind !== "directory" || parent === undefined) return ok(folders);
  const provider = state.provider(to);
  if (!provider.ok) return provider;
  const lineage = await provider.value.folderLineage(parent);
  if (!lineage.ok) return lineage.error.code === "NOT_FOUND" ? ok(folders) : lineage;
  if (source.identity !== undefined && lineage.value.includes(source.identity)) {
    return err(intoItself(mode, source, to));
  }
  const [direct] = lineage.value;
  if (direct !== undefined) folders.add(direct);
  return ok(folders);
}

/** The error of a folder that was found among the folders it is copied or moved into. */
export function intoItself(mode: TransferMode, source: Entry, to: VfsPath): DomainError {
  return domainError("CYCLE", `A folder cannot be ${mode === "copy" ? "copied" : "moved"} into itself`, {
    from: source.path.toString(),
    to: to.toString(),
  });
}
