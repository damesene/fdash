import type { VfsPathDto } from "@fdash-app/contracts";
import { kindOf } from "../tab-kinds/registry.ts";
import type { PanelState, TabLocation, TabState, WorkspaceState } from "./workspace-state.ts";
import { archiveHolder, sameLocation } from "./workspace-state.ts";

/** At most this many paths go into one `mounts.inUse` message (the contract's limit). */
const MAX_MOUNTS_IN_USE = 200;

/**
 * The paths tabs show (their kinds' `openPaths`) that lie inside a mounted archive (brief 5.3): the client reports
 * them in `mounts.inUse`, so the core keeps those mounts open while the tabs show them. Each
 * distinct location once, in panel and tab order.
 */
export function mountsInUse(state: WorkspaceState): readonly VfsPathDto[] {
  const paths: VfsPathDto[] = [];
  for (const panel of state.panels) {
    for (const tab of panel.tabs) {
      for (const path of kindOf(tab).openPaths(tab)) {
        if (path.mount === undefined || paths.some((known) => sameLocation(known, path))) continue;
        paths.push(path);
        if (paths.length === MAX_MOUNTS_IN_USE) return paths;
      }
    }
  }
  return paths;
}

/** The mount roots `location` lies in, outermost first. */
function mountRoots(location: VfsPathDto): readonly VfsPathDto[] {
  const roots: VfsPathDto[] = [];
  for (let at: VfsPathDto | undefined = location; at?.mount !== undefined; at = at.mount.source) {
    roots.unshift({ rootId: at.rootId, mount: at.mount, segments: [] });
  }
  return roots;
}

/**
 * Moves every tab shown inside one of the closed mounts (`mounts.closed`: the plugin was disabled,
 * the archive changed) to the folder holding the outermost archive, the cursor on it. Locked tabs
 * move too: their folder is gone.
 */
export function leaveMounts(state: WorkspaceState, closed: readonly VfsPathDto[]): WorkspaceState {
  const move = (tab: TabState): TabState => {
    const location: TabLocation = tab.location;
    if (location?.mount === undefined) return tab;
    const roots = mountRoots(location);
    if (!roots.some((root) => closed.some((gone) => sameLocation(root, gone)))) return tab;
    const outermost = roots[0]?.mount?.source;
    if (outermost === undefined) return tab;
    const { folder, archive } = archiveHolder(outermost);
    return { ...tab, location: folder, selection: [], cursor: archive };
  };
  const update = (panel: PanelState): PanelState => {
    const tabs = panel.tabs.map(move);
    return tabs.every((tab, index) => tab === panel.tabs[index]) ? panel : { ...panel, tabs };
  };
  const [left, right] = state.panels;
  const panels = [update(left), update(right)] as const;
  return panels[0] === left && panels[1] === right ? state : { ...state, panels };
}
