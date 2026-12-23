import { type KeyboardEvent, type PointerEvent, useState } from "react";
import { cn } from "./cn.ts";
import { FOCUS_RING } from "./focus-ring.ts";

/** A key the focused splitter understands; the app turns it into a ratio. */
export type SplitterKey = "left" | "right" | "home" | "end" | "reset";

export interface SplitterProps {
  /** Accessible name, e.g. "Panel width". */
  readonly label: string;
  /** The left side's share in percent (`aria-valuenow`). */
  readonly value: number;
  readonly min: number;
  readonly max: number;
  /** The ratio as read out and shown in the tip while dragging, e.g. "60 : 40". */
  readonly valueText: string;
  /**
   * The pointer is at `offset` pixels from the left edge of the splitter's container, `width`
   * pixels wide (while dragging).
   */
  readonly onDrag: (offset: number, width: number) => void;
  /** A drag ended: the value now is the one to keep. */
  readonly onDragEnd: () => void;
  readonly onKey: (key: SplitterKey) => void;
  /** Double click: back to half each. */
  readonly onReset: () => void;
}

const KEYS: Readonly<Record<string, SplitterKey>> = {
  ArrowLeft: "left",
  ArrowRight: "right",
  Home: "home",
  End: "end",
  Enter: "reset",
};

/**
 * A vertical splitter between two side-by-side areas (owner decision 2026-12-20): a 1 px line with
 * a wider grab zone, the accent colour on hover, focus and while dragging, a tip with the ratio
 * while dragging. Keyboard focusable (`role="separator"`): Left and Right, Home and End, Enter.
 * Props in, events out: the ratio maths is the app's. Its container is its parent element.
 */
export function Splitter(props: SplitterProps) {
  const [dragging, setDragging] = useState(false);
  const report = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.parentElement?.getBoundingClientRect();
    if (box !== undefined) props.onDrag(event.clientX - box.left, box.width);
  };
  return (
    // biome-ignore lint/a11y/useSemanticElements: a focusable window splitter (WAI-ARIA) is a separator with a value; <hr> cannot take focus or a value.
    <div
      role="separator"
      tabIndex={0}
      aria-label={props.label}
      aria-orientation="vertical"
      aria-valuenow={Math.round(props.value)}
      aria-valuemin={Math.round(props.min)}
      aria-valuemax={Math.round(props.max)}
      aria-valuetext={props.valueText}
      data-dragging={dragging ? "" : undefined}
      className={cn(
        "relative z-10 w-px cursor-col-resize touch-none bg-border",
        FOCUS_RING,
        // The grab zone: about 8 px around the visible line.
        "before:absolute before:inset-y-0 before:-inset-x-1 before:content-['']",
        "hover:bg-accent focus-visible:bg-accent data-dragging:bg-accent",
      )}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture?.(event.pointerId);
        setDragging(true);
      }}
      onPointerMove={(event) => {
        if (dragging) report(event);
      }}
      onPointerUp={() => {
        if (!dragging) return;
        setDragging(false);
        props.onDragEnd();
      }}
      onPointerCancel={() => {
        if (!dragging) return;
        setDragging(false);
        props.onDragEnd();
      }}
      onDoubleClick={props.onReset}
      onKeyDown={(event: KeyboardEvent) => {
        const key = KEYS[event.key];
        if (key === undefined) return;
        event.preventDefault();
        // The app keymap must not see these keys as list commands.
        event.stopPropagation();
        props.onKey(key);
      }}
    >
      {dragging ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute top-2 left-1/2 -translate-x-1/2 rounded-sm border border-border bg-surface px-1.5 py-0.5 text-meta whitespace-nowrap text-fg shadow-md"
        >
          {props.valueText}
        </span>
      ) : null}
    </div>
  );
}
