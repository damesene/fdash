import type { VfsPathDto } from "@fdash-app/contracts";
import { tabOpenPaths } from "../tab-kinds/tab-questions.ts";
import { allTabs, sameLocation, type WorkspaceState } from "./workspace-state.ts";

/** At most this many paths go into one `mounts.inUse` message (the contract's limit). */
const MAX_MOUNTS_IN_USE = 200;

/**
 * The paths tabs show (their kinds' `openPaths`) that lie inside a mounted archive (brief 5.3): the client reports
 * them in `mounts.inUse`, so the core keeps those mounts open while the tabs show them. Each
 * distinct location once, in panel and tab order, then those of tabs in windows of their own.
 */
export function mountsInUse(state: WorkspaceState): readonly VfsPathDto[] {
  const paths: VfsPathDto[] = [];
  for (const tab of [...allTabs(state), ...state.detached.map((entry) => entry.tab)]) {
    for (const path of tabOpenPaths(tab)) {
      if (path.mount === undefined || paths.some((known) => sameLocation(known, path))) continue;
      paths.push(path);
      if (paths.length === MAX_MOUNTS_IN_USE) return paths;
    }
  }
  return paths;
}
