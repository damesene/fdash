import { useLayoutEffect, useRef, useState } from "react";
import { useBackEntry } from "./back-entry.tsx";
import { cn } from "./cn.ts";
import { FOCUS_RING } from "./focus-ring.ts";
import { HIT_AREA } from "./hit-area.ts";
import { Icon } from "./icons.tsx";
import type { MenuItem } from "./menu-item.ts";
import { MenuList } from "./menu-list.tsx";
import { PRESS_FEEDBACK } from "./press-feedback.ts";

interface DrillMenuProps {
  readonly label: string;
  readonly items: readonly MenuItem[];
  readonly onSelect: (id: string) => void;
  readonly onAction?: (actionId: string, itemId: string) => void;
  /** The back row's accessible name for the submenu shown ("Back from Archive"). */
  readonly backLabel: (submenuLabel: string) => string;
}

/**
 * A menu in a bottom sheet (coarse input) whose submenu items drill in: the sheet then shows the
 * submenu's items under a "‹ <submenu>" back row. The back row, and the environment's Back
 * (a phone's system back), return to the parent level before Back closes the sheet.
 */
export function DrillMenu({ label, items, onSelect, onAction, backLabel }: DrillMenuProps) {
  const [path, setPath] = useState<readonly MenuItem[]>([]);
  const shown = path.at(-1);
  const frame = useRef<HTMLDivElement>(null);
  const cameFrom = useRef<string | null>(null);
  const up = () => {
    cameFrom.current = shown?.id ?? null;
    setPath((current) => current.slice(0, -1));
  };
  // Focus follows the level: the first item of a submenu, the submenu's item when back.
  useLayoutEffect(() => {
    if (path.length === 0 && cameFrom.current === null) return;
    const items = [
      ...(frame.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)') ?? []),
    ];
    const back =
      cameFrom.current === null
        ? undefined
        : items.find((item) => item.dataset.menuItemId === cameFrom.current);
    (back ?? items[0])?.focus();
    cameFrom.current = null;
  }, [path]);
  return (
    <div ref={frame} className="grid gap-(--fd-control-gap)">
      {shown === undefined ? null : (
        <>
          <BackEntry key={path.length} onBack={up} />
          <button
            type="button"
            aria-label={backLabel(shown.label)}
            onClick={up}
            className={cn(
              "flex min-h-control w-full cursor-default items-center rounded-sm border-0 bg-transparent px-2",
              "text-left font-[inherit] text-[length:inherit] font-semibold text-fg",
              "hover:bg-hover-bg focus-visible:bg-hover-bg",
              FOCUS_RING,
              HIT_AREA,
              PRESS_FEEDBACK,
            )}
          >
            <span aria-hidden="true" className="mr-2 flex shrink-0 text-muted-fg">
              <Icon name="submenuBack" className="size-(--fd-icon-size)" />
            </span>
            <span className="min-w-0 flex-1">{shown.label}</span>
          </button>
          <hr className="my-0.5 h-px w-full border-0 bg-border" />
        </>
      )}
      <MenuList
        key={shown?.id ?? ""}
        label={shown?.label ?? label}
        items={shown?.children ?? items}
        onSelect={onSelect}
        {...(onAction === undefined ? {} : { onAction })}
        submenus={{ kind: "drill", onDrill: (item) => setPath((current) => [...current, item]) }}
      />
    </div>
  );
}

/** While mounted (a submenu is shown), Back returns to the parent level first. */
function BackEntry({ onBack }: { readonly onBack: () => void }) {
  useBackEntry(onBack);
  return null;
}
