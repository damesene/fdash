import * as Popover from "@radix-ui/react-popover";
import { type KeyboardEvent, type ReactNode, useRef } from "react";
import { NO_BROWSER_MENU } from "./browser-menu-guard.ts";
import { cn } from "./cn.ts";
import type { MenuItem } from "./menu-item.ts";
import type { MenuItemButtonProps } from "./menu-item-button.tsx";
import { usePortalContainer } from "./ui-root.tsx";

interface SubmenuFlyoutProps {
  readonly item: MenuItem;
  readonly open: boolean;
  /** Opened with the keyboard (Right Arrow, Enter): focus moves into the flyout. */
  readonly byKeyboard: boolean;
  readonly onOpen: (byKeyboard: boolean) => void;
  readonly onClose: () => void;
  readonly onSelect: (id: string) => void;
  readonly renderItem: (props: Omit<MenuItemButtonProps, "item">) => ReactNode;
  readonly renderList: (props: {
    readonly onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void;
  }) => ReactNode;
}

/** The first item of a menu that can take focus. */
function focusFirstItem(content: Element | null): void {
  content?.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)')?.focus();
}

/**
 * A submenu item on fine input and its flyout beside it (a popup at the item, kept inside the
 * window). Hovering the item, Right Arrow or Enter opens it; the keys move focus into it, Left
 * Arrow or Escape closes it and returns focus to the item. The flyout is rendered inside the
 * parent menu's React tree, so a press in it is no press outside the parent menu.
 */
export function SubmenuFlyout(props: SubmenuFlyoutProps) {
  const { item, open, byKeyboard, onOpen, onClose, renderItem, renderList } = props;
  const container = usePortalContainer();
  const trigger = useRef<HTMLButtonElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const keyboard = useRef(byKeyboard);
  keyboard.current = byKeyboard;
  // Opened with the keys: focus moves in (into a flyout a hover already opened, at once).
  const openByKeyboard = () => {
    if (open) focusFirstItem(content.current);
    else onOpen(true);
  };
  const close = (refocus: boolean) => {
    onClose();
    if (refocus) trigger.current?.focus();
  };
  return (
    <>
      {renderItem({
        ref: trigger,
        submenu: { expanded: open },
        // A click from the keyboard (Enter, Space) has no pointer detail: focus moves in.
        onClick: (event) => (event.detail === 0 ? openByKeyboard() : onOpen(false)),
        onPointerEnter: (event) => {
          if (event.pointerType === "mouse" && !open) onOpen(false);
        },
        onKeyDown: (event) => {
          if (event.key !== "ArrowRight") return;
          event.preventDefault();
          openByKeyboard();
        },
      })}
      {open ? (
        <Popover.Root
          open
          onOpenChange={(next) => {
            if (!next) close(false);
          }}
        >
          <Popover.Anchor virtualRef={trigger} />
          <Popover.Portal container={container}>
            <Popover.Content
              ref={content}
              aria-label={item.label}
              side="right"
              align="start"
              sideOffset={4}
              collisionPadding={8}
              {...NO_BROWSER_MENU}
              onOpenAutoFocus={(event) => {
                event.preventDefault();
                if (keyboard.current)
                  focusFirstItem(event.currentTarget instanceof Element ? event.currentTarget : null);
              }}
              onCloseAutoFocus={(event) => event.preventDefault()}
              onEscapeKeyDown={(event) => {
                event.preventDefault();
                close(true);
              }}
              className={cn(
                "z-50 max-h-(--radix-popover-content-available-height) min-w-48 overflow-auto",
                "rounded-md border border-border bg-surface p-1 text-fg shadow-md outline-none",
              )}
            >
              {renderList({
                onKeyDown: (event) => {
                  if (event.key !== "ArrowLeft") return;
                  event.preventDefault();
                  event.stopPropagation();
                  close(true);
                },
              })}
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      ) : null}
    </>
  );
}
