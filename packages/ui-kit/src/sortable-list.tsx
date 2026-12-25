import {
  type Announcements,
  closestCenter,
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  type Modifier,
  PointerSensor,
  type PointerSensorProps,
  type UniqueIdentifier,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { Fragment, type ReactNode, useEffect, useRef, useState } from "react";
import { clicksAfterDrag } from "./clicks-after-drag.ts";
import { cn } from "./cn.ts";
import { FOCUS_RING } from "./focus-ring.ts";
import { HIT_AREA } from "./hit-area.ts";
import { Icon } from "./icons.tsx";
import type { MenuAnchor } from "./menu.tsx";
import { SortableMoveMenu, type SortableMoveStrings } from "./sortable-move-menu.tsx";

export interface SortableListItem {
  readonly id: string;
  /** The item's name: the handle's accessible name and the announcements use it. */
  readonly label: string;
  /** What the row shows after its handle (buttons acting on the item, its name). */
  readonly content: ReactNode;
}

/**
 * The texts of a sortable list: the handle's name ("Move Movies"), the instructions a screen
 * reader gives on the handle, and what it announces while an item is moved (positions count from 1).
 */
export interface SortableListStrings {
  readonly handle: (label: string) => string;
  readonly instructions: string;
  readonly pickedUp: (label: string, position: number, count: number) => string;
  readonly movedTo: (label: string, position: number, count: number) => string;
  readonly dropped: (label: string, position: number, count: number) => string;
  readonly cancelled: (label: string, position: number, count: number) => string;
  /** The menu a click on a handle opens (`SortableMoveMenu`). */
  readonly move: SortableMoveStrings;
}

export interface SortableListProps {
  /** Accessible name of the list (when the page holds more than one). */
  readonly label?: string;
  readonly items: readonly SortableListItem[];
  /** The item `id` was dropped so it ends up at `toIndex` (an index of the list after the move). */
  readonly onMove: (id: string, toIndex: number) => void;
  readonly strings: SortableListStrings;
  /**
   * A marker line before the item at `index` (`items.length`: after the last), saying what the
   * items above and below it are ("Shown as icons on this screen ↑", "In More ↓").
   */
  readonly divider?: { readonly index: number; readonly above: string; readonly below: string };
}

/** Drags a row by its handle; a click right after the drop counts. */
class HandleSensor extends PointerSensor {
  constructor(props: PointerSensorProps) {
    const clicks = clicksAfterDrag(props);
    super(clicks.props);
    clicks.watch(this);
  }
}

/** Items move up and down only. */
const verticalOnly: Modifier = ({ transform }) => ({ ...transform, x: 0 });

/**
 * A list the user puts in order by dragging (owner decision 2026-12-22, the bookmarks): each row
 * starts with a handle (the grip icon, finger-sized on touch through `--fd-hit-area`). A mouse, a
 * pen or a finger drags the row by its handle only, so a swipe elsewhere still scrolls the list.
 * The keyboard works on the focused handle: Space or Enter picks the item up, the arrow keys move
 * it, Space or Enter drops it and Escape cancels; a screen reader hears each step
 * (`strings`). A click or tap on the handle without dragging opens a menu that moves the item up,
 * down, to the top or to the bottom (owner decision 2026-12-23, WCAG 2.5.7). Each row is named after its item. An optional marker line splits the list in two
 * named parts (the action bar settings: icons and More). Props in, `onMove` out: the list draws
 * `items` in the order given.
 */
export function SortableList({ label, items, onMove, strings, divider }: SortableListProps) {
  const sensors = useSensors(
    useSensor(HandleSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const ids = items.map((item) => item.id);
  const lastOver = useRef<UniqueIdentifier | null>(null);
  // While an item is moved, Escape cancels the move only: marked handled before a dialog or the
  // app's keys see it, it closes nothing else (the list's own key handling still gets it).
  const [moving, setMoving] = useState(false);
  // The list's document body: the live region goes there (see `accessibility`).
  const [list, setList] = useState<HTMLUListElement | null>(null);
  const body = list?.ownerDocument.body ?? null;
  useEffect(() => {
    const view = body?.ownerDocument.defaultView;
    if (!moving || view === null || view === undefined) return undefined;
    const takeEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") event.preventDefault();
    };
    view.addEventListener("keydown", takeEscape, true);
    return () => view.removeEventListener("keydown", takeEscape, true);
  }, [moving, body]);
  const count = items.length;
  const labelOf = (id: UniqueIdentifier) => items.find((item) => item.id === id)?.label ?? String(id);
  const positionOf = (id: UniqueIdentifier | undefined) =>
    id === undefined ? 0 : ids.indexOf(String(id)) + 1;
  const announcements: Announcements = {
    onDragStart: ({ active }) => {
      lastOver.current = active.id;
      return strings.pickedUp(labelOf(active.id), positionOf(active.id), count);
    },
    // Only a new place is announced (the item starts over its own place).
    onDragOver: ({ active, over }) => {
      if (over === null || over.id === lastOver.current) return undefined;
      lastOver.current = over.id;
      return strings.movedTo(labelOf(active.id), positionOf(over.id), count);
    },
    onDragEnd: ({ active, over }) =>
      strings.dropped(labelOf(active.id), positionOf(over?.id ?? active.id), count),
    onDragCancel: ({ active }) => strings.cancelled(labelOf(active.id), positionOf(active.id), count),
  };
  const dropped = ({ active, over }: DragEndEvent) => {
    setMoving(false);
    if (over === null || active.id === over.id) return;
    const to = ids.indexOf(String(over.id));
    if (to !== -1) onMove(String(active.id), to);
  };
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      modifiers={[verticalOnly]}
      accessibility={{
        announcements,
        screenReaderInstructions: { draggable: strings.instructions },
        // The live region goes to the body: inside a pager page, a modal opened over it (Radix
        // `hideOthers` keeps live regions visible) would mark the page's siblings hidden and,
        // on closing, unmark the pager's own `aria-hidden`.
        ...(body === null ? {} : { container: body }),
      }}
      onDragStart={() => setMoving(true)}
      onDragCancel={() => setMoving(false)}
      onDragEnd={dropped}
    >
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>
        <ul
          ref={setList}
          aria-label={label}
          className="m-0 grid list-none gap-1 p-0 coarse:gap-(--fd-control-gap) coarse:py-1"
        >
          {items.map((item, index) => (
            <Fragment key={item.id}>
              {divider?.index === index ? <Divider {...divider} /> : null}
              <SortableRow
                item={item}
                handleLabel={strings.handle(item.label)}
                index={index}
                count={count}
                move={strings.move}
                onMove={(toIndex) => onMove(item.id, toIndex)}
              />
            </Fragment>
          ))}
          {divider?.index === items.length ? <Divider {...divider} /> : null}
        </ul>
      </SortableContext>
    </DndContext>
  );
}

/** The marker line between two parts of the list: a separator named by both parts. */
function Divider({ above, below }: { readonly above: string; readonly below: string }) {
  return (
    <li role="none" className="grid gap-0.5 px-1 text-meta text-muted-fg">
      <hr aria-label={`${above} ${below}`} className="m-0 border-0 border-t-2 border-dashed border-accent" />
      <span aria-hidden="true" className="flex justify-between gap-2">
        <span>{above}</span>
        <span>{below}</span>
      </span>
    </li>
  );
}

function SortableRow({
  item,
  handleLabel,
  index,
  count,
  move,
  onMove,
}: {
  readonly item: SortableListItem;
  readonly handleLabel: string;
  readonly index: number;
  readonly count: number;
  readonly move: SortableMoveStrings;
  readonly onMove: (toIndex: number) => void;
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, isDragging } = useSortable({
    id: item.id,
  });
  const [menuAt, setMenuAt] = useState<MenuAnchor | null>(null);
  return (
    <li
      ref={setNodeRef}
      aria-label={item.label}
      style={{ "--sort-y": `${transform?.y ?? 0}px` }}
      className={cn(
        "flex min-w-0 translate-y-(--sort-y) items-center gap-1 coarse:gap-(--fd-control-gap)",
        isDragging
          ? "relative z-10 rounded-sm bg-surface shadow-md"
          : "transition-transform motion-reduce:transition-none",
      )}
    >
      <button
        ref={setActivatorNodeRef}
        type="button"
        {...attributes}
        {...listeners}
        aria-label={handleLabel}
        aria-haspopup="menu"
        onClick={(event) => {
          // A pointer's click (`detail` counts its clicks); Enter and Space pick the item up instead.
          if (event.detail > 0) setMenuAt(event.currentTarget);
        }}
        className={cn(
          HIT_AREA,
          FOCUS_RING,
          "flex size-control shrink-0 cursor-grab touch-none items-center justify-center rounded-sm border-0 bg-transparent p-0 text-muted-fg active:cursor-grabbing [&_svg]:size-(--fd-icon-size)",
        )}
      >
        <Icon name="grip" />
      </button>
      {menuAt === null ? null : (
        <SortableMoveMenu
          itemLabel={item.label}
          index={index}
          count={count}
          strings={move}
          anchor={menuAt}
          onMove={onMove}
          onClose={() => setMenuAt(null)}
        />
      )}
      {item.content}
    </li>
  );
}
