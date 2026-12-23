import { Menu, type MenuAnchor } from "./menu.tsx";
import type { MenuItem } from "./menu-item.ts";

/** The names of the move menu's items (a sortable list's `strings.move`). */
export interface SortableMoveStrings {
  /** The menu's name ("Move Movies"). */
  readonly label: (label: string) => string;
  readonly up: string;
  readonly down: string;
  readonly top: string;
  readonly bottom: string;
}

/** The menu's items for the item at `index` of `count`: a move that would change nothing is disabled. */
function moveItems(strings: SortableMoveStrings, index: number, count: number): MenuItem[] {
  const first = index === 0;
  const last = index === count - 1;
  return [
    { id: "up", label: strings.up, icon: "moveUp", disabled: first },
    { id: "down", label: strings.down, icon: "moveDown", disabled: last },
    { id: "top", label: strings.top, disabled: first },
    { id: "bottom", label: strings.bottom, disabled: last },
  ];
}

/** Where a choice of the menu moves the item at `index` of `count`. */
function target(choice: string, index: number, count: number): number {
  if (choice === "up") return index - 1;
  if (choice === "down") return index + 1;
  if (choice === "top") return 0;
  return count - 1;
}

/**
 * The menu a click or tap on a sortable row's handle opens (owner decision 2026-12-23, WCAG 2.5.7
 * dragging movements): Move up, Move down, Move to top and Move to bottom, so an item is put in
 * order without dragging. Dragging the handle and its keys stay as they are.
 */
export function SortableMoveMenu(props: {
  readonly itemLabel: string;
  readonly index: number;
  readonly count: number;
  readonly strings: SortableMoveStrings;
  readonly anchor: MenuAnchor;
  readonly onMove: (toIndex: number) => void;
  readonly onClose: () => void;
}) {
  const { index, count } = props;
  return (
    <Menu
      label={props.strings.label(props.itemLabel)}
      items={moveItems(props.strings, index, count)}
      anchor={props.anchor}
      onSelect={(choice) => props.onMove(target(choice, index, count))}
      onClose={props.onClose}
    />
  );
}
