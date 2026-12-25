import type { VfsPathDto } from "@fdash-app/contracts";
import { archiveHolder, sameLocation } from "../../workspace/tab-location.ts";
import type { FolderData } from "./folder-data.ts";

/** The mount roots `location` lies in, outermost first. */
function mountRoots(location: VfsPathDto): readonly VfsPathDto[] {
  const roots: VfsPathDto[] = [];
  for (let at: VfsPathDto | undefined = location; at?.mount !== undefined; at = at.mount.source) {
    roots.unshift({ rootId: at.rootId, mount: at.mount, segments: [] });
  }
  return roots;
}

/**
 * Moves a tab shown inside one of the closed mounts (`mounts.closed`: the plugin was disabled, the
 * archive changed) to the folder holding the outermost archive, the cursor on it. A locked tab moves
 * too: its folder is gone.
 */
export function leaveMounts(folder: FolderData, closed: readonly VfsPathDto[]): FolderData {
  const { location } = folder;
  if (location?.mount === undefined) return folder;
  const roots = mountRoots(location);
  if (!roots.some((root) => closed.some((gone) => sameLocation(root, gone)))) return folder;
  const outermost = roots[0]?.mount?.source;
  if (outermost === undefined) return folder;
  const holder = archiveHolder(outermost);
  return { ...folder, location: holder.folder, selection: [], cursor: holder.archive };
}
