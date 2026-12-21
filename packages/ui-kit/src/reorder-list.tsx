import { type PointerEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { cn } from "./cn.ts";
import { edgeScrollStep, scrollParent } from "./edge-scroll.ts";
import { Glyph, type IconSource } from "./glyph.tsx";
import { IconButton } from "./icon-button.tsx";
import { Icon } from "./icons.tsx";

export interface ReorderListItem {
  readonly id: string;
  /** The item's name (a command's title); also the row's accessible name. */
  readonly label: string;
  readonly icon: IconSource;
  /** The user may take the item out of the list (a plugin command on the action bar). */
  readonly removable?: boolean;
}

export interface ReorderListProps {
  /** Accessible name of the list. */
  readonly label: string;
  readonly items: readonly ReorderListItem[];
  /** Moves the item at `from` so it ends up at `to` (indexes of the list before and after). */
  readonly onMove: (from: number, to: number) => void;
  /** Accessible names of an item's buttons, e.g. "Move Refresh up". */
  readonly moveUpLabel: (item: string) => string;
  readonly moveDownLabel: (item: string) => string;
  /** Takes the removable item at `index` out, with its button named `removeLabel(item)`. */
  readonly remove?: { readonly label: (item: string) => string; readonly onRemove: (index: number) => void };
  /**
   * A marker line before the item at `index` (`items.length`: after the last), saying what the
   * items above and below it are ("Shown as icons on this screen ↑", "In More ↓").
   */
  readonly divider?: { readonly index: number; readonly above: string; readonly below: string };
}

interface Drag {
  readonly from: number;
  readonly to: number;
  /** How far the pointer moved since the press, in CSS pixels. */
  readonly dy: number;
}

/**
 * The index an item dragged from `from` lands on: how many of the other rows have their middle
 * above the pointer.
 */
function dropIndex(rows: readonly (HTMLElement | null)[], from: number, y: number): number {
  let index = 0;
  for (const [at, row] of rows.entries()) {
    if (at === from || row === null) continue;
    const box = row.getBoundingClientRect();
    if (box.top + box.height / 2 < y) index += 1;
  }
  return index;
}

/** Where a row shows the drop line while another one is dragged onto its place. */
function dropSide(drag: Drag | null, index: number): "before" | "after" | undefined {
  if (drag === null || drag.to === drag.from || index !== drag.to) return undefined;
  return drag.to < drag.from ? "before" : "after";
}

/**
 * A list the user puts in order (owner decision 2026-12-20, the action bar settings): each row has
 * a grip to drag it with a mouse, a pen or a finger (pointer events; the grip does not scroll the
 * page), its icon and name, and Move up and Move down buttons for the keyboard and screen
 * readers. Dragging near the top or bottom edge of the scrolling container (a dialog taller than
 * a phone screen) scrolls it (`edge-scroll.ts`). An optional marker line splits the list in two
 * named parts; an item marked `removable` has a Remove button too. Props in, `onMove` and
 * `remove.onRemove` out.
 */
export function ReorderList({
  label,
  items,
  onMove,
  moveUpLabel,
  moveDownLabel,
  remove,
  divider,
}: ReorderListProps) {
  const rows = useRef<(HTMLLIElement | null)[]>([]);
  const list = useRef<HTMLUListElement | null>(null);
  const buttons = useRef(new Map<string, HTMLButtonElement | null>());
  const [drag, setDrag] = useState<Drag | null>(null);
  // The running drag, for the pointer handlers and the edge scrolling frames alike.
  const dragging = useRef<{
    readonly from: number;
    readonly pressY: number;
    readonly scroller: Element | null;
    readonly pressScroll: number;
    y: number;
    frame: number | null;
  } | null>(null);
  // After a move by button the row is drawn elsewhere: its button keeps the focus.
  const [focusAfterMove, setFocusAfterMove] = useState<string | null>(null);
  useLayoutEffect(() => {
    if (focusAfterMove === null) return;
    const [id, direction] = focusAfterMove.split("\n");
    const other = direction === "up" ? "down" : "up";
    const target = buttons.current.get(`${id}\n${direction}`);
    const fallback = buttons.current.get(`${id}\n${other}`);
    (target?.disabled === false ? target : fallback)?.focus();
    setFocusAfterMove(null);
  }, [focusAfterMove]);

  const stopDrag = () => {
    const current = dragging.current;
    if (current?.frame !== null && current?.frame !== undefined) cancelAnimationFrame(current.frame);
    dragging.current = null;
    setDrag(null);
  };
  // A drag never outlives the list.
  useEffect(
    () => () => {
      const frame = dragging.current?.frame;
      if (frame !== null && frame !== undefined) cancelAnimationFrame(frame);
    },
    [],
  );

  /** Draws the drag where the pointer is, counting what the container scrolled since the press. */
  const follow = () => {
    const current = dragging.current;
    if (current === null) return;
    const scrolled = (current.scroller?.scrollTop ?? 0) - current.pressScroll;
    setDrag({
      from: current.from,
      to: dropIndex(rows.current, current.from, current.y),
      dy: current.y - current.pressY + scrolled,
    });
  };

  /** One frame of edge scrolling while the drag lasts. */
  const scrollFrame = () => {
    const current = dragging.current;
    if (current === null || current.scroller === null) return;
    const box = current.scroller.getBoundingClientRect();
    const step = edgeScrollStep(current.y, box.top, box.bottom);
    if (step !== 0) {
      const before = current.scroller.scrollTop;
      current.scroller.scrollTop = before + step;
      if (current.scroller.scrollTop !== before) follow();
    }
    current.frame = requestAnimationFrame(scrollFrame);
  };

  const move = (index: number, by: -1 | 1, id: string) => {
    onMove(index, index + by);
    setFocusAfterMove(`${id}\n${by < 0 ? "up" : "down"}`);
  };

  const grip = (index: number) => ({
    onPointerDown: (event: PointerEvent<HTMLSpanElement>) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      const scroller = list.current === null ? null : scrollParent(list.current);
      dragging.current = {
        from: index,
        pressY: event.clientY,
        scroller,
        pressScroll: scroller?.scrollTop ?? 0,
        y: event.clientY,
        frame: null,
      };
      setDrag({ from: index, to: index, dy: 0 });
      if (scroller !== null) dragging.current.frame = requestAnimationFrame(scrollFrame);
    },
    onPointerMove: (event: PointerEvent<HTMLSpanElement>) => {
      if (dragging.current === null) return;
      dragging.current.y = event.clientY;
      follow();
    },
    onPointerUp: () => {
      if (drag !== null && drag.to !== drag.from) onMove(drag.from, drag.to);
      stopDrag();
    },
    onPointerCancel: stopDrag,
  });

  const marker = (index: number) =>
    divider === undefined || divider.index !== index ? null : (
      <li key="divider" role="none" className="grid gap-0.5 px-1 text-meta text-muted-fg">
        <hr
          aria-label={`${divider.above} ${divider.below}`}
          className="m-0 border-0 border-t-2 border-dashed border-accent"
        />
        <span aria-hidden="true" className="flex justify-between gap-2">
          <span>{divider.above}</span>
          <span>{divider.below}</span>
        </span>
      </li>
    );

  return (
    <ul ref={list} aria-label={label} className="m-0 grid list-none gap-1 p-0">
      {items.map((item, index) => (
        <ReorderRow
          key={item.id}
          index={index}
          item={item}
          drag={drag}
          marker={marker(index)}
          rowRef={(element) => {
            rows.current[index] = element;
          }}
        >
          <span
            aria-hidden="true"
            data-testid="reorder-grip"
            className="flex size-control shrink-0 cursor-grab touch-none items-center justify-center text-muted-fg active:cursor-grabbing [&_svg]:size-(--fd-icon-size)"
            {...grip(index)}
          >
            <Icon name="grip" />
          </span>
          <Glyph source={item.icon} className="size-(--fd-icon-size) shrink-0" />
          <span className="min-w-0 flex-1 truncate">{item.label}</span>
          <IconButton
            ref={(element) => void buttons.current.set(`${item.id}\nup`, element)}
            label={moveUpLabel(item.label)}
            variant="ghost"
            disabled={index === 0}
            onClick={() => move(index, -1, item.id)}
          >
            <Icon name="moveUp" />
          </IconButton>
          <IconButton
            ref={(element) => void buttons.current.set(`${item.id}\ndown`, element)}
            label={moveDownLabel(item.label)}
            variant="ghost"
            disabled={index === items.length - 1}
            onClick={() => move(index, 1, item.id)}
          >
            <Icon name="moveDown" />
          </IconButton>
          {item.removable === true && remove !== undefined ? (
            <IconButton
              label={remove.label(item.label)}
              variant="ghost"
              onClick={() => remove.onRemove(index)}
            >
              <Icon name="remove" />
            </IconButton>
          ) : null}
        </ReorderRow>
      ))}
      {marker(items.length)}
    </ul>
  );
}

/** One row (and the marker line before it): the dragged row follows the pointer. */
function ReorderRow({
  index,
  item,
  drag,
  marker,
  rowRef,
  children,
}: {
  readonly index: number;
  readonly item: ReorderListItem;
  readonly drag: Drag | null;
  readonly marker: ReactNode;
  readonly rowRef: (element: HTMLLIElement | null) => void;
  readonly children: ReactNode;
}) {
  const dragged = drag?.from === index;
  const side = dropSide(drag, index);
  return (
    <>
      {marker}
      <li
        ref={rowRef}
        aria-label={item.label}
        style={{ "--drag-y": dragged ? `${drag.dy}px` : undefined }}
        className={cn(
          "relative flex min-h-control items-center gap-(--fd-control-gap) rounded-sm border border-border bg-surface px-1",
          dragged && "z-10 translate-y-(--drag-y) shadow-md",
          side !== undefined &&
            "before:absolute before:inset-x-0 before:h-0.5 before:bg-accent before:content-['']",
          side === "before" && "before:-top-1",
          side === "after" && "before:-bottom-1",
        )}
      >
        {children}
      </li>
    </>
  );
}
