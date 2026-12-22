import type { WorkspaceStore } from "../workspace/workspace-store.ts";
import { useCursorKeepsPlace } from "./use-cursor-keeps-place.ts";
import { useNarrowedSelection } from "./use-narrowed-selection.ts";
import type { NarrowingOf, PanelView } from "./use-panel-view.ts";

/**
 * Keeps the tabs' marks and cursors in step with the rows their panels show: a narrowing unmarks
 * what it hides (`useNarrowedSelection`) and a cursor whose row went away takes the place of that
 * row (`useCursorKeepsPlace`).
 */
export function useTabsFollowRows(
  store: WorkspaceStore,
  views: readonly [PanelView, PanelView],
  narrowingOf: NarrowingOf,
): void {
  useNarrowedSelection(store, views);
  useCursorKeepsPlace(store, views, narrowingOf);
}
