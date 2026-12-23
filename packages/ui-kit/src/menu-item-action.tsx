import * as RovingFocus from "@radix-ui/react-roving-focus";
import { cn } from "./cn.ts";
import { FOCUS_RING } from "./focus-ring.ts";
import { Glyph } from "./glyph.tsx";
import { HIT_AREA } from "./hit-area.ts";
import type { MenuItemAction } from "./menu-item.ts";
import { PRESS_FEEDBACK } from "./press-feedback.ts";

export interface MenuItemActionButtonProps {
  readonly action: MenuItemAction;
  readonly onClick: () => void;
}

/**
 * The trailing button of a menu item's row (`MenuItem.action`): an icon-only menu item named by
 * its label (also its tooltip), reached with the arrow keys after the item it belongs to.
 */
export function MenuItemActionButton({ action, onClick }: MenuItemActionButtonProps) {
  return (
    <RovingFocus.Item asChild focusable={action.disabled !== true}>
      <button
        type="button"
        role="menuitem"
        aria-label={action.label}
        title={action.label}
        disabled={action.disabled === true}
        data-menu-item-id={action.id}
        onClick={onClick}
        className={cn(
          "flex size-control shrink-0 cursor-default items-center justify-center rounded-sm border-0",
          "bg-transparent p-0 text-muted-fg hover:bg-hover-bg hover:text-fg",
          "focus-visible:bg-hover-bg disabled:opacity-50",
          FOCUS_RING,
          HIT_AREA,
          PRESS_FEEDBACK,
        )}
      >
        <span aria-hidden="true" className="flex">
          <Glyph source={action.icon} className="size-(--fd-icon-size)" />
        </span>
      </button>
    </RovingFocus.Item>
  );
}
