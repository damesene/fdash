import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { IconButton } from "./icon-button.tsx";
import { Icon } from "./icons.tsx";
import { Menu, type MenuItem, useMenuPopup } from "./menu.tsx";

export interface OverflowBarItem {
  readonly id: string;
  readonly content: ReactNode;
  /** What stands for it in the menu; an item without it always stays in the bar. */
  readonly menu?: Omit<MenuItem, "id">;
  /** It takes the room that is left, and gives it back first. */
  readonly grows?: boolean;
  /** It stands in the menu also where there is room. */
  readonly rare?: boolean;
}

export interface OverflowBarProps {
  /** The accessible name of the bar. */
  readonly label: string;
  readonly items: readonly OverflowBarItem[];
  readonly menuLabel: string;
  readonly onMenuSelect: (id: string) => void;
  /** Which items of these widths fit; the app decides (web-core `fitting`). */
  readonly fits: (
    widths: readonly number[],
    room: {
      readonly room: number;
      readonly gap: number;
      readonly menu: number;
      readonly always: ReadonlySet<number>;
    },
  ) => ReadonlySet<number>;
}

/** One line of controls; those without room go into a menu at its end. Fields wrap to a line of their own where they must. */
export function OverflowBar({ label, items, menuLabel, onMenuSelect, fits }: OverflowBarProps) {
  const bar = useRef<HTMLDivElement>(null);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const shown = useFitting(bar, items, fits);
  const popup = useMenuPopup();
  const inMenu = items.filter(
    (item, at) => item.menu !== undefined && (item.rare === true || !shown.has(at)),
  );
  return (
    // biome-ignore lint/a11y/useSemanticElements: a group of controls of any kind; a fieldset would add a legend.
    <div ref={bar} role="group" aria-label={label} className="flex min-w-0 flex-wrap items-end gap-2">
      {items.map((item, at) =>
        inMenu.includes(item) ? null : (
          <span
            key={item.id}
            data-bar-item={at}
            className={
              item.grows === true ? "min-w-(--fd-field-min-width) flex-1" : "max-w-full min-w-0 shrink-0"
            }
          >
            {item.content}
          </span>
        ),
      )}
      {inMenu.length === 0 ? null : (
        <IconButton
          label={menuLabel}
          variant="ghost"
          aria-haspopup={popup}
          aria-expanded={anchor !== null}
          onClick={(event) => setAnchor(event.currentTarget)}
        >
          <Icon name="more" />
        </IconButton>
      )}
      {anchor === null ? null : (
        <Menu
          label={menuLabel}
          items={inMenu.flatMap(({ id, menu }) => (menu === undefined ? [] : [{ id, ...menu }]))}
          anchor={anchor}
          onSelect={onMenuSelect}
          onClose={() => setAnchor(null)}
        />
      )}
    </div>
  );
}

const GAP = 8;
const MENU = 44;

/** Measures the items that show and decides anew when the bar or its items change. An item in the menu keeps its last width. */
function useFitting(
  bar: { readonly current: HTMLDivElement | null },
  items: readonly OverflowBarItem[],
  fits: OverflowBarProps["fits"],
): ReadonlySet<number> {
  const widths = useRef(new Map<string, number>());
  const [shown, setShown] = useState<ReadonlySet<number>>(() => new Set(items.keys()));
  const latest = useRef({ items, fits });
  latest.current = { items, fits };
  const decide = () => {
    const box = bar.current;
    if (box === null) return;
    const now = latest.current;
    for (const element of box.querySelectorAll<HTMLElement>("[data-bar-item]")) {
      const item = now.items[Number(element.dataset.barItem)];
      // One that grows is as wide as the bar lets it, which says nothing: it needs its least width.
      const least = Number.parseFloat(getComputedStyle(element).minWidth) || 0;
      if (item !== undefined) widths.current.set(item.id, item.grows === true ? least : element.offsetWidth);
    }
    const always = new Set([...now.items.keys()].filter((at) => now.items[at]?.menu === undefined));
    const own = now.items.map(({ id, rare }) => (rare === true ? 0 : (widths.current.get(id) ?? 0)));
    // With a rare item the menu is there anyway.
    const hasMenu = now.items.some(({ rare }) => rare === true);
    const place = hasMenu
      ? { room: box.clientWidth - MENU - GAP, menu: 0 }
      : { room: box.clientWidth, menu: MENU };
    const next = now.fits(own, { ...place, gap: GAP, always });
    setShown((before) =>
      before.size === next.size && [...next].every((at) => before.has(at)) ? before : next,
    );
  };
  // Without a list of dependencies: what an item shows may have changed its width.
  useLayoutEffect(decide);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `bar` is a ref, and `decide` reads the latest items.
  useLayoutEffect(() => {
    const box = bar.current;
    if (box === null || typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(() => decide());
    observer.observe(box);
    return () => observer.disconnect();
  }, []);
  return shown;
}
