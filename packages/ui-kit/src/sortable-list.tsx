import {
  type Announcements,
  closestCenter,
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  MeasuringStrategy,
  type Modifier,
  PointerSensor,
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
import { type ReactNode, useEffect, useRef, useState } from "react";
import { cn } from "./cn.ts";
import { HIT_AREA } from "./hit-area.ts";
import { Icon } from "./icons.tsx";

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
}

export interface SortableListProps {
  readonly items: readonly SortableListItem[];
  /** The item `id` was dropped so it ends up at `toIndex` (an index of the list after the move). */
  readonly onMove: (id: string, toIndex: number) => void;
  readonly strings: SortableListStrings;
}

/** Items move up and down only. */
const verticalOnly: Modifier = ({ transform }) => ({ ...transform, x: 0 });

/** Rows are measured before a move starts (see `measuring` below). */
const MEASURING = { droppable: { strategy: MeasuringStrategy.Always } };

/**
 * A list the user puts in order by dragging (owner decision 2026-12-22, the bookmarks): each row
 * starts with a handle (the grip icon, finger-sized on touch through `--fd-hit-area`). A mouse, a
 * pen or a finger drags the row by its handle only, so a swipe elsewhere still scrolls the list.
 * The keyboard works on the focused handle: Space or Enter picks the item up, the arrow keys move
 * it, Space or Enter drops it and Escape cancels; a screen reader hears each step
 * (`strings`). Props in, `onMove` out: the list draws `items` in the order given.
 */
export function SortableList({ items, onMove, strings }: SortableListProps) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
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
      // The rows are measured before a move starts, not after it: otherwise an arrow key pressed
      // right after Space picked an item up finds no measured rows and is lost (a short list, so
      // measuring always costs nothing).
      measuring={MEASURING}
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
        <ul ref={setList} className="m-0 grid list-none gap-1 p-0 coarse:gap-(--fd-control-gap) coarse:py-1">
          {items.map((item) => (
            <SortableRow key={item.id} item={item} handleLabel={strings.handle(item.label)} />
          ))}
        </ul>
      </SortableContext>
    </DndContext>
  );
}

function SortableRow({
  item,
  handleLabel,
}: {
  readonly item: SortableListItem;
  readonly handleLabel: string;
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, isDragging } = useSortable({
    id: item.id,
  });
  return (
    <li
      ref={setNodeRef}
      style={{ "--sort-y": `${transform?.y ?? 0}px` }}
      className={cn(
        "flex min-w-0 translate-y-(--sort-y) items-center gap-1 coarse:gap-(--fd-control-gap)",
        isDragging ? "relative z-10 rounded-sm bg-surface shadow-md" : "transition-transform",
      )}
    >
      <button
        ref={setActivatorNodeRef}
        type="button"
        {...attributes}
        {...listeners}
        aria-label={handleLabel}
        className={cn(
          HIT_AREA,
          "flex size-control shrink-0 cursor-grab touch-none items-center justify-center rounded-sm border-0 bg-transparent p-0 text-muted-fg outline-none focus-visible:ring-2 focus-visible:ring-accent active:cursor-grabbing [&_svg]:size-(--fd-icon-size)",
        )}
      >
        <Icon name="grip" />
      </button>
      {item.content}
    </li>
  );
}
