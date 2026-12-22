import * as RovingFocus from "@radix-ui/react-roving-focus";
import { Fragment, type KeyboardEvent, type ReactNode, useState } from "react";
import { hasSubmenu, type MenuItem } from "./menu-item.ts";
import { MenuItemActionButton } from "./menu-item-action.tsx";
import { MenuItemButton } from "./menu-item-button.tsx";
import { SubmenuFlyout } from "./menu-submenu.tsx";

/** How an item with `children` opens: a flyout beside it (fine input), or the sheet drills in (coarse). */
type SubmenuMode =
  { readonly kind: "flyout" } | { readonly kind: "drill"; readonly onDrill: (item: MenuItem) => void };

interface MenuListProps {
  readonly label: string;
  readonly items: readonly MenuItem[];
  readonly onSelect: (id: string) => void;
  /** A press on an item's trailing button (`MenuItem.action`): the action's id and the item's. */
  readonly onAction?: (actionId: string, itemId: string) => void;
  readonly submenus: SubmenuMode;
  /** Keys pressed in the list before its own handling (a flyout's Left Arrow). */
  readonly onKeyDown?: (event: KeyboardEvent<HTMLDivElement>) => void;
}

/**
 * The items of a menu as a `menu` with arrow-key navigation (Radix roving focus, Home and End,
 * wrapping); disabled items are skipped. An item with `children` opens its submenu as `submenus`
 * says; only one flyout is open at a time.
 */
export function MenuList({ label, items, onSelect, onAction, submenus, onKeyDown }: MenuListProps) {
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
                    {...(onAction === undefined ? {} : { onAction })}
                    submenus={submenus}
                    {...listProps}
                  />
                )}
              />
            ) : (
              <WithAction item={item} onAction={onAction} onPointerEnter={() => setOpen(null)}>
                <MenuItemButton
                  item={item}
                  onClick={() =>
                    hasSubmenu(item) && submenus.kind === "drill" ? submenus.onDrill(item) : onSelect(item.id)
                  }
                  onPointerEnter={() => setOpen(null)}
                  {...(hasSubmenu(item) ? { submenu: { expanded: false } } : {})}
                />
              </WithAction>
            )}
          </Fragment>
        ))}
      </div>
    </RovingFocus.Root>
  );
}

/** An item with a trailing button (`MenuItem.action`) shares its row with it; others stand alone. */
function WithAction({
  item,
  onAction,
  onPointerEnter,
  children,
}: {
  readonly item: MenuItem;
  readonly onAction: ((actionId: string, itemId: string) => void) | undefined;
  readonly onPointerEnter: () => void;
  readonly children: ReactNode;
}) {
  const action = item.action;
  if (action === undefined) return children;
  return (
    <div className="flex min-w-0 items-center gap-(--fd-control-gap)" onPointerEnter={onPointerEnter}>
      <div className="min-w-0 flex-1">{children}</div>
      <MenuItemActionButton action={action} onClick={() => onAction?.(action.id, item.id)} />
    </div>
  );
}
