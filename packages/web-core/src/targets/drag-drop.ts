/**
 * Drag to tab and to the other panel (brief 11.5, 11.7 item 8): what a drag carries and where a
 * drop goes. The app's drag layer only reports the pressed row and the drop target.
 */
import type { VfsPathDto } from "@fdash/contracts";
import type { ActionItem } from "../commands/file-commands.ts";
import type { Row } from "../listing/listing-view.ts";
import { inSelectionMode } from "../listing/touch-interaction.ts";
import {
  activeTab,
  type EntryNameDto,
  type PanelIndex,
  sameLocation,
  sameName,
  type TabState,
  type WorkspaceState,
} from "../workspace/workspace-state.ts";

/** Where dragged items can be dropped: a tab (its folder) or a panel (its active tab's folder). */
export type DropTarget =
  { readonly kind: "tab"; readonly tabId: string } | { readonly kind: "panel"; readonly panel: PanelIndex };

export function isDropTarget(value: unknown): value is DropTarget {
  if (typeof value !== "object" || value === null || !("kind" in value)) return false;
  if (value.kind === "tab") return "tabId" in value && typeof value.tabId === "string";
  return value.kind === "panel" && "panel" in value && (value.panel === 0 || value.panel === 1);
}

export interface DragPayload {
  /** The folder the items are dragged from. */
  readonly from: VfsPathDto;
  readonly items: readonly ActionItem[];
  /**
   * The pressed row when it is outside the selection: it alone is dragged and the cursor moves to
   * it; `null` when the selection is dragged.
   */
  readonly single: EntryNameDto | null;
}

function pressedRow(tab: TabState, rows: readonly Row[], index: number | null): Row | null {
  if (index === null || tab.location === null) return null;
  const row = rows[index];
  return row === undefined || row.kind === "root" ? null : row;
}

const isSelected = (tab: TabState, name: EntryNameDto) =>
  tab.selection.some((selected) => sameName(selected, name));

/**
 * Whether a drag may start from the row pressed (`null`: the press was not on a row). A mouse
 * drags any entry; a finger only drags an item already selected, in selection mode, so a
 * long-press elsewhere still selects.
 */
export function canStartDrag(
  tab: TabState,
  rows: readonly Row[],
  index: number | null,
  pointer: "mouse" | "touch",
): boolean {
  const row = pressedRow(tab, rows, index);
  if (row === null) return false;
  return pointer === "mouse" || (inSelectionMode(tab) && isSelected(tab, row.name));
}

/** What a drag from row `index` carries: the selection when the row is in it, else the row. */
export function dragPayload(tab: TabState, rows: readonly Row[], index: number | null): DragPayload | null {
  const row = pressedRow(tab, rows, index);
  if (row === null || tab.location === null) return null;
  const inSelection = isSelected(tab, row.name);
  const chosen = inSelection ? rows.filter((candidate) => isSelected(tab, candidate.name)) : [row];
  return {
    from: tab.location,
    items: chosen.map((item) => ({ path: item.path, displayName: item.displayName })),
    single: inSelection ? null : row.name,
  };
}

/**
 * The folder a drop on `target` goes to, or `null` when there is nothing to do: the target shows
 * no folder (the roots overview, a tab closed meanwhile) or it is the folder the items came from.
 */
export function dropTargetLocation(
  workspace: WorkspaceState,
  target: DropTarget,
  from: VfsPathDto,
): VfsPathDto | null {
  const location =
    target.kind === "panel"
      ? activeTab(workspace, target.panel).location
      : [...workspace.panels[0].tabs, ...workspace.panels[1].tabs].find((tab) => tab.id === target.tabId)
          ?.location;
  if (location === null || location === undefined || sameLocation(location, from)) return null;
  return location;
}
