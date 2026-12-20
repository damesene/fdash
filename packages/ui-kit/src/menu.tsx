import * as Popover from "@radix-ui/react-popover";
import * as RovingFocus from "@radix-ui/react-roving-focus";
import type { ReactNode } from "react";
import { useBackEntry } from "./back-entry.tsx";
import { cn } from "./cn.ts";
import { Dialog } from "./dialog.tsx";
import { useFocusReturn } from "./focus-return.ts";
import { HIT_AREA } from "./hit-area.ts";
import { Sheet } from "./sheet.tsx";
import { useInputDensity, usePortalContainer } from "./ui-root.tsx";

export interface MenuItem {
  /** Passed to `onSelect`; usually a command id. */
  readonly id: string;
  readonly label: string;
  readonly disabled?: boolean;
}

/** Something with a position on screen to open a dropdown at: an element or a virtual point. */
export interface MenuAnchor {
  getBoundingClientRect(): DOMRect;
}

export interface MenuProps {
  /** The accessible name of the menu (and the heading of the sheet or dialog that holds it). */
  readonly title: string;
  readonly items: readonly MenuItem[];
  /** Runs an item; `onClose` is called first, so the menu is gone before the item runs. */
  readonly onSelect: (id: string) => void;
  /** Escape, or a click outside: the owner closes the menu by unmounting it. */
  readonly onClose: () => void;
  /** Where a dropdown opens on fine input; without it the menu opens as a small dialog. */
  readonly anchor?: MenuAnchor;
}

/**
 * A menu of commands, shown while mounted. On coarse input it is a bottom `Sheet`; on fine input a
 * dropdown at `anchor`, or a `Dialog` without one. The items are a `menu` with arrow-key
 * navigation (Radix roving focus, Home and End, wrapping); disabled items are skipped. Focus
 * starts on the first enabled item and returns where it was when the menu closes.
 */
export function Menu({ title, items, onSelect, onClose, anchor }: MenuProps) {
  const input = useInputDensity();
  const list = (
    <MenuList
      title={title}
      items={items}
      onSelect={(id) => {
        onClose();
        onSelect(id);
      }}
    />
  );
  if (input === "coarse") {
    return (
      <Sheet title={title} onClose={onClose}>
        {list}
      </Sheet>
    );
  }
  if (anchor === undefined) {
    return (
      <Dialog title={title} onClose={onClose} className="w-[min(20rem,calc(100vw-1rem))] p-2">
        {list}
      </Dialog>
    );
  }
  return (
    <MenuDropdown title={title} anchor={anchor} onClose={onClose}>
      {list}
    </MenuDropdown>
  );
}

interface MenuDropdownProps {
  readonly title: string;
  readonly anchor: MenuAnchor;
  readonly onClose: () => void;
  readonly children: ReactNode;
}

function MenuDropdown({ title, anchor, onClose, children }: MenuDropdownProps) {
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
          aria-label={title}
          side="bottom"
          align="start"
          collisionPadding={8}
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
  readonly title: string;
  readonly items: readonly MenuItem[];
  readonly onSelect: (id: string) => void;
}

function MenuList({ title, items, onSelect }: MenuListProps) {
  return (
    <RovingFocus.Root asChild orientation="vertical" loop>
      <div role="menu" aria-label={title} aria-orientation="vertical" className="grid gap-(--fd-control-gap)">
        {items.map((item) => (
          <RovingFocus.Item key={item.id} asChild focusable={item.disabled !== true}>
            <button
              type="button"
              role="menuitem"
              disabled={item.disabled === true}
              onClick={() => onSelect(item.id)}
              className={cn(
                "flex min-h-control w-full cursor-default items-center rounded-sm border-0 bg-transparent px-2",
                "text-left font-[inherit] text-[length:inherit] text-fg wrap-anywhere outline-none",
                "hover:bg-hover-bg focus-visible:bg-hover-bg focus-visible:ring-2 focus-visible:ring-accent",
                "disabled:opacity-50",
                HIT_AREA,
              )}
            >
              {item.label}
            </button>
          </RovingFocus.Item>
        ))}
      </div>
    </RovingFocus.Root>
  );
}
