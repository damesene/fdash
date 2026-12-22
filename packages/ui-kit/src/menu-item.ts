import type { IconSource } from "./glyph.tsx";

export interface MenuItem {
  /** Passed to `onSelect`; usually a command id. A submenu's id names it (never selected). */
  readonly id: string;
  readonly label: string;
  /** An icon before the label (decorative: the item is named by its label). */
  readonly icon?: IconSource;
  readonly disabled?: boolean;
  /** The key chord that runs it too, shown after the label as a hint (e.g. "F8"). */
  readonly shortcut?: string;
  /** A separator line goes before the item (a group of items starts). */
  readonly separatorBefore?: boolean;
  /** The default choice: drawn in the accent colour, and focus starts on it. */
  readonly preferred?: boolean;
  /** Something behind it waits for the user: a dot after the label, this text its description. */
  readonly attention?: string;
  /**
   * The item opens a submenu of these items instead of being selected: a flyout beside it on fine
   * input, the sheet drilled into them on coarse input.
   */
  readonly children?: readonly MenuItem[];
  /**
   * A button at the end of the item's row that acts on the item in another way (a saved tab set's
   * "Add <name> to tabs"): a menu item of its own, after the item; a press passes its id and the
   * item's to the menu's `onAction`.
   */
  readonly action?: MenuItemAction;
}

/** The trailing button of a menu item: its id, its accessible name (and tooltip) and its icon. */
export interface MenuItemAction {
  readonly id: string;
  readonly label: string;
  readonly icon: IconSource;
  readonly disabled?: boolean;
}

/** Whether the item opens a submenu. */
export function hasSubmenu(item: MenuItem): item is MenuItem & { readonly children: readonly MenuItem[] } {
  return item.children !== undefined;
}
