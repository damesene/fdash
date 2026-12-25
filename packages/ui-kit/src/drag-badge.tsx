import { cn } from "./cn.ts";
import { Icon } from "./icons.tsx";

/**
 * What a drop at the pointer would do: copy, move (Shift held), ask after the drop (a finger's
 * drop with the menu: not known yet), hand the items to a page, or nothing (not allowed there).
 */
export type DragBadgeMode = "copy" | "move" | "ask" | "hand" | "refused";

export interface DragBadgeProps {
  readonly mode: DragBadgeMode;
  /** How many items are dragged, shown beside the icon. */
  readonly count: string;
  /** The pointer, in viewport pixels: the badge sits just right of and below it. */
  readonly x: number;
  readonly y: number;
  /** What it says to assistive technology, e.g. "Copy 2 items" or "Cannot drop here". */
  readonly label: string;
}

const ICON = {
  copy: "dragCopy",
  move: "dragMove",
  ask: "dragAsk",
  hand: "dragAsk",
  refused: "dragRefused",
} as const;

/**
 * The drag image of files dragged in the app (Total Commander style): a document with a plus
 * (copy), a red minus (move) or nothing inside (the drop asks, or a page takes the items), or a "not allowed" sign, and the number of items beside it, just
 * below and right of the pointer; on touch further right and level with the finger, so the finger
 * does not cover it (`--fd-drag-offset-x`). It never takes pointer events, so the target under it is hit.
 */
export function DragBadge({ mode, count, x, y, label }: DragBadgeProps) {
  return (
    <div
      role="img"
      aria-label={label}
      className="pointer-events-none fixed top-(--drag-y) left-(--drag-x) z-50 flex translate-x-(--fd-drag-offset-x) translate-y-3 coarse:-translate-y-1/2 items-center gap-1 rounded-sm border border-border bg-surface px-1 py-0.5 text-fg shadow-md"
      style={{ "--drag-x": `${x}px`, "--drag-y": `${y}px` }}
    >
      <span data-testid="drag-icon" className="flex">
        <Icon
          name={ICON[mode]}
          className={cn(
            "size-(--fd-icon-size)",
            mode === "copy"
              ? "text-drag-copy"
              : mode === "move"
                ? "text-drag-move"
                : mode === "ask" || mode === "hand"
                  ? "text-fg"
                  : "text-muted-fg",
          )}
        />
      </span>
      <span className="text-meta tabular-nums">{count}</span>
    </div>
  );
}
