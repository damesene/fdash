import {
  activeTab,
  backEndsSelection,
  type Layout,
  type Platform,
  type WorkspaceState,
} from "@fdash/web-core";
import { useEffect, useRef } from "react";

/**
 * System back ends selection mode in the single layout (brief 11.7 item 5): while
 * `backEndsSelection` holds, a back entry exists (`Platform.pushBackEntry`) and using it runs
 * `selection.clear`. When selection mode ends otherwise (Escape, the last item toggled off) the
 * entry is removed, so no stray history entry stays behind. Dialogs handle back themselves first.
 */
export function useSelectionBack(
  platform: Platform,
  layout: Layout | undefined,
  workspace: WorkspaceState,
  run: (commandId: string) => void,
): void {
  const wanted = layout !== undefined && backEndsSelection(layout, activeTab(workspace));
  const runRef = useRef(run);
  runRef.current = run;
  useEffect(() => {
    if (!wanted) return undefined;
    return platform.pushBackEntry(() => runRef.current("selection.clear"));
  }, [platform, wanted]);
}
