/**
 * Whether files can be written into a folder: it lies directly in a root (not inside a mounted
 * archive, which is read-only in v1) and that root is writable. Copy and move targets, paste, the
 * folder picker and the share target all ask this.
 */
import type { RootDto, VfsPathDto } from "@fdash-app/contracts";
import { activeTab, listedFolder, type WorkspaceState } from "../workspace/workspace-state.ts";

export function isWritableLocation(roots: readonly RootDto[], path: VfsPathDto): boolean {
  return (
    path.mount === undefined &&
    roots.some((root) => root.path.rootId === path.rootId && root.capabilities.writable)
  );
}

/**
 * The active tab's folder when files can be written into it (`isWritable`, usually
 * {@link isWritableLocation}); `null` in the roots overview or a read-only folder. Paste, New
 * folder, Rename, Delete and moving out all ask this.
 */
export function writableActiveFolder(context: {
  readonly workspace: WorkspaceState;
  readonly isWritable: (path: VfsPathDto) => boolean;
}): VfsPathDto | null {
  const location = listedFolder(activeTab(context.workspace));
  return location !== null && context.isWritable(location) ? location : null;
}
