import * as RovingFocus from "@radix-ui/react-roving-focus";
import { Fragment, type KeyboardEvent, useState } from "react";
import { hasSubmenu, type MenuItem } from "./menu-item.ts";
import { MenuItemButton } from "./menu-item-button.tsx";
import { SubmenuFlyout } from "./menu-submenu.tsx";

/** How an item with `children` opens: a flyout beside it (fine input), or the sheet drills in (coarse). */
type SubmenuMode =
  { readonly kind: "flyout" } | { readonly kind: "drill"; readonly onDrill: (item: MenuItem) => void };

interface MenuListProps {
  readonly label: string;
  readonly items: readonly MenuItem[];
  readonly onSelect: (id: string) => void;
  readonly submenus: SubmenuMode;
  /** Keys pressed in the list before its own handling (a flyout's Left Arrow). */
  readonly onKeyDown?: (event: KeyboardEvent<HTMLDivElement>) => void;
}

/**
 * The items of a menu as a `menu` with arrow-key navigation (Radix roving focus, Home and End,
 * wrapping); disabled items are skipped. An item with `children` opens its submenu as `submenus`
 * says; only one flyout is open at a time.
 */
export function MenuList({ label, items, onSelect, submenus, onKeyDown }: MenuListProps) {
  const [open, setOpen] = useState<{ readonly id: string; readonly byKeyboard: boolean } | null>(null);
  return (
    <RovingFocus.Root asChild orientation="vertical" loop>
      <div
        role="menu"
        aria-label={label}
        aria-orientation="vertical"
        className="grid gap-(--fd-control-gap)"
        {...(onKeyDown === undefined ? {} : { onKeyDown })}
      >
        {items.map((item) => (
          <Fragment key={item.id}>
            {item.separatorBefore === true ? <hr className="my-0.5 h-px w-full border-0 bg-border" /> : null}
            {hasSubmenu(item) && submenus.kind === "flyout" ? (
              <SubmenuFlyout
                item={item}
                open={open?.id === item.id}
                byKeyboard={open?.byKeyboard === true}
                onOpen={(byKeyboard) => setOpen({ id: item.id, byKeyboard })}
                onClose={() => setOpen(null)}
                onSelect={onSelect}
                renderItem={(props) => <MenuItemButton item={item} {...props} />}
                renderList={(listProps) => (
                  <MenuList
                    label={item.label}
                    items={item.children}
                    onSelect={onSelect}
                    submenus={submenus}
                    {...listProps}
                  />
                )}
              />
            ) : (
              <MenuItemButton
                item={item}
                onClick={() =>
                  hasSubmenu(item) && submenus.kind === "drill" ? submenus.onDrill(item) : onSelect(item.id)
                }
                onPointerEnter={() => setOpen(null)}
                {...(hasSubmenu(item) ? { submenu: { expanded: false } } : {})}
              />
            )}
          </Fragment>
        ))}
      </div>
    </RovingFocus.Root>
  );
}
