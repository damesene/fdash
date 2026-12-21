import * as Popover from "@radix-ui/react-popover";
import * as RovingFocus from "@radix-ui/react-roving-focus";
import { Fragment, type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { useBackEntry } from "./back-entry.tsx";
import { NO_BROWSER_MENU } from "./browser-menu-guard.ts";
import { cn } from "./cn.ts";
import { useFocusReturn } from "./focus-return.ts";
import { Glyph, type IconSource } from "./glyph.tsx";
import { HIT_AREA } from "./hit-area.ts";
import { PRESS_FEEDBACK } from "./press-feedback.ts";
import { Sheet } from "./sheet.tsx";
import { useInputDensity, usePortalContainer } from "./ui-root.tsx";

export interface MenuItem {
  /** Passed to `onSelect`; usually a command id. */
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
}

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
}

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
 * 2026-12-20). The items are a `menu` with arrow-key navigation (Radix roving focus, Home and End,
 * wrapping); disabled items are skipped. Focus starts on the preferred item, else the first
 * enabled one, and returns where it was when the menu closes. The browser's own context menu never opens over it.
 */
export function Menu({ label, items, onSelect, onClose, anchor, popupOnTouch = false }: MenuProps) {
  const input = useInputDensity();
  const list = (
    <MenuList
      label={label}
      items={items}
      onSelect={(id) => {
        onClose();
        onSelect(id);
      }}
    />
  );
  if (input === "coarse" && !(popupOnTouch && anchor !== undefined)) {
    return (
      <Sheet title={label} onClose={onClose}>
        {list}
      </Sheet>
    );
  }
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
      <Popover.Portal container={container}>
        <Popover.Content
          aria-label={label}
          side="bottom"
          align="start"
          collisionPadding={8}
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

interface MenuListProps {
  readonly label: string;
  readonly items: readonly MenuItem[];
  readonly onSelect: (id: string) => void;
}

function MenuList({ label, items, onSelect }: MenuListProps) {
  return (
    <RovingFocus.Root asChild orientation="vertical" loop>
      <div role="menu" aria-label={label} aria-orientation="vertical" className="grid gap-(--fd-control-gap)">
        {items.map((item) => (
          <Fragment key={item.id}>
            {item.separatorBefore === true ? <hr className="my-0.5 h-px w-full border-0 bg-border" /> : null}
            <RovingFocus.Item asChild focusable={item.disabled !== true}>
              <button
                type="button"
                role="menuitem"
                // Named by the label alone; the shortcut is announced as a shortcut.
                aria-label={item.label}
                {...(item.shortcut === undefined ? {} : { "aria-keyshortcuts": item.shortcut })}
                disabled={item.disabled === true}
                data-autofocus={item.preferred === true ? "" : undefined}
                onClick={() => onSelect(item.id)}
                className={cn(
                  "flex min-h-control w-full cursor-default items-center rounded-sm border-0 bg-transparent px-2",
                  "text-left font-[inherit] text-[length:inherit] text-fg wrap-anywhere outline-none",
                  "hover:bg-hover-bg focus-visible:bg-hover-bg focus-visible:ring-2 focus-visible:ring-accent",
                  "disabled:opacity-50",
                  item.preferred === true &&
                    "bg-accent text-accent-fg hover:bg-accent focus-visible:bg-accent",
                  HIT_AREA,
                  PRESS_FEEDBACK,
                )}
              >
                {item.icon === undefined ? null : (
                  <span
                    aria-hidden="true"
                    data-testid="menu-item-icon"
                    className={cn(
                      "mr-2 flex shrink-0",
                      item.preferred === true ? "text-accent-fg" : "text-muted-fg",
                    )}
                  >
                    <Glyph source={item.icon} className="size-(--fd-icon-size)" />
                  </span>
                )}
                <span className="min-w-0 flex-1">{item.label}</span>
                {item.shortcut === undefined ? null : (
                  <span className="shrink-0 pl-4 text-meta text-muted-fg coarse:hidden" aria-hidden="true">
                    {item.shortcut}
                  </span>
                )}
              </button>
            </RovingFocus.Item>
          </Fragment>
        ))}
      </div>
    </RovingFocus.Root>
  );
}
