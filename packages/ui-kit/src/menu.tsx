import * as Popover from "@radix-ui/react-popover";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { useBackEntry } from "./back-entry.tsx";
import { NO_BROWSER_MENU } from "./browser-menu-guard.ts";
import { cn } from "./cn.ts";
import { useFocusReturn } from "./focus-return.ts";
import { useMenuBoundary } from "./menu-boundary.tsx";
import { DrillMenu } from "./menu-drill.tsx";
import type { MenuItem } from "./menu-item.ts";
import { MenuList } from "./menu-list.tsx";
import { Sheet } from "./sheet.tsx";
import { useInputDensity, usePortalContainer } from "./ui-root.tsx";

/** Something with a position on screen to open a dropdown at: an element or a virtual point. */
export interface MenuAnchor {
  getBoundingClientRect(): DOMRect;
}

export interface MenuProps {
  /** The accessible name of the menu (and the heading of the sheet or dialog that holds it). */
  readonly label: string;
  readonly items: readonly MenuItem[];
  /** Runs an item; `onClose` is called first, so the menu is gone before the item runs. */
  readonly onSelect: (id: string) => void;
  /**
   * Runs an item's trailing button (`MenuItem.action`) with the action's id and the item's;
   * `onClose` is called first, as for `onSelect`.
   */
  readonly onAction?: (actionId: string, itemId: string) => void;
  /** Escape, or a click outside: the owner closes the menu by unmounting it. */
  readonly onClose: () => void;
  /**
   * Where the popup opens on fine input: the pointer (a point) or the element it was opened from.
   * Without it, the element that has focus when the menu opens.
   */
  readonly anchor?: MenuAnchor;
  /**
   * A popup at `anchor` on coarse input too, instead of the bottom sheet: for a menu that belongs
   * to the point a finger just left (the drop menu of a touch drag, owner decision 2026-12-21).
   * Its items keep the coarse touch size. Needs `anchor`.
   */
  readonly popupOnTouch?: boolean;
  /**
   * The accessible name of the back row of a submenu the sheet drilled into (coarse input), given
   * the submenu's label; the row shows "‹ <submenu>".
   */
  readonly backLabel?: (submenuLabel: string) => string;
}

export type { MenuItem } from "./menu-item.ts";

/** A point on screen to open a menu at (the pointer). */
export function pointAnchor(x: number, y: number): MenuAnchor {
  return { getBoundingClientRect: () => new DOMRect(x, y, 0, 0) };
}

/**
 * What a button that opens a `Menu` announces (`aria-haspopup`): the `menu` popup on fine input,
 * the bottom `Sheet` (a dialog holding the menu) on coarse input. Read here, where the choice
 * between the two is made.
 */
export function useMenuPopup(): "menu" | "dialog" {
  return useInputDensity() === "coarse" ? "dialog" : "menu";
}

/**
 * A menu of commands, shown while mounted. On coarse input it is a bottom `Sheet`; on fine input
 * (mouse and keyboard) always a popup at `anchor`, never a centred dialog (owner decision
 * 2026-12-20). An item with `children` opens a submenu (owner decision 2026-12-21): a flyout beside
 * it on fine input, the sheet drilled into it on coarse input; the choice is made here only. The items are a `menu` with arrow-key navigation (Radix roving focus, Home and End,
 * wrapping); disabled items are skipped. Focus starts on the preferred item, else the first
 * enabled one, and returns where it was when the menu closes. The browser's own context menu never opens over it.
 */
export function Menu({
  label,
  items,
  onSelect,
  onAction,
  onClose,
  anchor,
  popupOnTouch = false,
  backLabel = (submenuLabel) => `Back from ${submenuLabel}`,
}: MenuProps) {
  const input = useInputDensity();
  const select = (id: string) => {
    onClose();
    onSelect(id);
  };
  const actions =
    onAction === undefined
      ? {}
      : {
          onAction: (actionId: string, itemId: string) => {
            onClose();
            onAction(actionId, itemId);
          },
        };
  if (input === "coarse" && !(popupOnTouch && anchor !== undefined)) {
    return (
      <Sheet title={label} onClose={onClose}>
        <DrillMenu label={label} items={items} onSelect={select} backLabel={backLabel} {...actions} />
      </Sheet>
    );
  }
  const list = (
    <MenuList label={label} items={items} onSelect={select} submenus={{ kind: "flyout" }} {...actions} />
  );
  if (anchor === undefined) return <AtFocusedElement label={label} onClose={onClose} list={list} />;
  return (
    <MenuDropdown label={label} anchor={anchor} onClose={onClose}>
      {list}
    </MenuDropdown>
  );
}

/**
 * A popup without an anchor opens at the element that has focus when it opens: a probe is
 * rendered first to read it (before focus moves into the menu), then the popup.
 */
function AtFocusedElement(props: {
  readonly label: string;
  readonly onClose: () => void;
  readonly list: ReactNode;
}) {
  const probe = useRef<HTMLSpanElement>(null);
  const [anchor, setAnchor] = useState<MenuAnchor | null>(null);
  useLayoutEffect(() => {
    const focused = probe.current?.ownerDocument.activeElement;
    const usable = focused instanceof HTMLElement && focused !== focused.ownerDocument.body;
    setAnchor(usable ? focused : pointAnchor(0, 0));
  }, []);
  if (anchor === null) return <span ref={probe} hidden />;
  return (
    <MenuDropdown label={props.label} anchor={anchor} onClose={props.onClose}>
      {props.list}
    </MenuDropdown>
  );
}

interface MenuDropdownProps {
  readonly label: string;
  readonly anchor: MenuAnchor;
  readonly onClose: () => void;
  readonly children: ReactNode;
}

function MenuDropdown({ label, anchor, onClose, children }: MenuDropdownProps) {
  const container = usePortalContainer();
  const focus = useFocusReturn();
  // Kept inside the anchor's panel sideways when it fits there (`useMenuBoundary`).
  const region = useMenuBoundary(anchor, container);
  useBackEntry(onClose);
  return (
    <Popover.Root
      open
      modal
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Popover.Anchor virtualRef={{ current: anchor }} />
      {region.boundary === null ? null : (
        <Popover.Portal container={container}>{region.boundary}</Popover.Portal>
      )}
      <Popover.Portal container={container}>
        <Popover.Content
          aria-label={label}
          side="bottom"
          align="start"
          collisionPadding={8}
          {...(region.element === null ? {} : { collisionBoundary: region.element })}
          // A right button released over the menu (Windows opens the browser's menu on release).
          {...NO_BROWSER_MENU}
          {...focus}
          className={cn(
            "z-50 max-h-(--radix-popover-content-available-height) min-w-48 overflow-auto",
            "rounded-md border border-border bg-surface p-1 text-fg shadow-md outline-none",
          )}
        >
          {children}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
