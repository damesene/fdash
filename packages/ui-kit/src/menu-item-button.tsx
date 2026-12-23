import * as RovingFocus from "@radix-ui/react-roving-focus";
import type { KeyboardEvent, MouseEvent, PointerEvent, Ref } from "react";
import { AttentionDot } from "./attention-dot.tsx";
import { cn } from "./cn.ts";
import { FOCUS_RING } from "./focus-ring.ts";
import { Glyph } from "./glyph.tsx";
import { HIT_AREA } from "./hit-area.ts";
import { Icon } from "./icons.tsx";
import type { MenuItem } from "./menu-item.ts";
import { PRESS_FEEDBACK } from "./press-feedback.ts";

export interface MenuItemButtonProps {
  readonly item: MenuItem;
  readonly onClick: (event: MouseEvent<HTMLButtonElement>) => void;
  readonly onPointerEnter?: (event: PointerEvent<HTMLButtonElement>) => void;
  readonly onKeyDown?: (event: KeyboardEvent<HTMLButtonElement>) => void;
  /** The item opens a submenu: announced as such, with an arrow after the label. */
  readonly submenu?: { readonly expanded: boolean };
  readonly ref?: Ref<HTMLButtonElement>;
}

/** One item of a menu: icon, label and shortcut hint, or an arrow for a submenu. */
export function MenuItemButton({
  item,
  onClick,
  onPointerEnter,
  onKeyDown,
  submenu,
  ref,
}: MenuItemButtonProps) {
  return (
    <RovingFocus.Item asChild focusable={item.disabled !== true}>
      <button
        ref={ref}
        type="button"
        role="menuitem"
        // Named by the label alone; the shortcut is announced as a shortcut.
        aria-label={item.label}
        {...(item.shortcut === undefined ? {} : { "aria-keyshortcuts": item.shortcut })}
        {...(item.attention === undefined ? {} : { "aria-description": item.attention })}
        {...(submenu === undefined
          ? {}
          : { "aria-haspopup": "menu" as const, "aria-expanded": submenu.expanded })}
        disabled={item.disabled === true}
        data-autofocus={item.preferred === true ? "" : undefined}
        data-menu-item-id={item.id}
        onClick={onClick}
        {...(onPointerEnter === undefined ? {} : { onPointerEnter })}
        {...(onKeyDown === undefined ? {} : { onKeyDown })}
        className={cn(
          "flex min-h-control w-full cursor-default items-center rounded-sm border-0 bg-transparent px-2",
          "text-left font-[inherit] text-[length:inherit] text-fg wrap-anywhere",
          "hover:bg-hover-bg focus-visible:bg-hover-bg",
          FOCUS_RING,
          "disabled:opacity-50 aria-expanded:bg-hover-bg",
          item.preferred === true && "bg-accent text-accent-fg hover:bg-accent focus-visible:bg-accent",
          HIT_AREA,
          PRESS_FEEDBACK,
        )}
      >
        {item.icon === undefined ? null : (
          <span
            aria-hidden="true"
            data-testid="menu-item-icon"
            className={cn("mr-2 flex shrink-0", item.preferred === true ? "text-accent-fg" : "text-muted-fg")}
          >
            <Glyph source={item.icon} className="size-(--fd-icon-size)" />
          </span>
        )}
        <span className="min-w-0 flex-1">{item.label}</span>
        {item.attention === undefined ? null : <AttentionDot className="ml-2" />}
        {item.shortcut === undefined ? null : (
          <span className="shrink-0 pl-4 text-meta text-muted-fg coarse:hidden" aria-hidden="true">
            {item.shortcut}
          </span>
        )}
        {submenu === undefined ? null : (
          <span aria-hidden="true" className="flex shrink-0 pl-4 text-muted-fg">
            <Icon name="submenu" className="size-(--fd-icon-size)" />
          </span>
        )}
      </button>
    </RovingFocus.Item>
  );
}
