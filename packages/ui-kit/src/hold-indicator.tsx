import { useLayoutEffect, useRef, useState } from "react";
import { cn } from "./cn.ts";

export interface HoldIndicatorProps {
  /** The pointer, in CSS pixels from the viewport's left and top edges. */
  readonly x: number;
  readonly y: number;
  /** How full the ring is when it appears, from 0 to 1. */
  readonly progress: number;
  /** Milliseconds it takes from there to full. */
  readonly durationMs: number;
}

/**
 * A small ring beside the pointer that fills while a button is held (the right button held on a
 * file row opens the context menu when it is full, owner request 2026-12-21). Purely visual
 * (`aria-hidden`): what the hold does is the menu that opens. The app shows it while the hold
 * lasts and removes it when the hold ends; it fills by itself, a CSS transition over `durationMs`
 * from `progress` to full. With reduced motion it shows its empty track only, no filling.
 */
export function HoldIndicator({ x, y, progress, durationMs }: HoldIndicatorProps) {
  const fill = useRef<SVGCircleElement>(null);
  const [filling, setFilling] = useState(false);
  useLayoutEffect(() => {
    // Commit the starting fill to the style first, so the change to full is a transition.
    fill.current?.getBoundingClientRect();
    setFilling(true);
  }, []);
  return (
    <div
      aria-hidden="true"
      data-testid="hold-indicator"
      data-state={filling ? "filling" : "start"}
      className="pointer-events-none fixed top-(--y) left-(--x) z-50 translate-x-3 translate-y-3 rounded-full bg-surface p-0.5 shadow-md"
      style={{
        "--x": `${x}px`,
        "--y": `${y}px`,
        "--hold-from": String(100 * (1 - Math.min(1, Math.max(0, progress)))),
        "--duration": `${Math.max(0, durationMs)}ms`,
      }}
    >
      <svg viewBox="0 0 20 20" aria-hidden="true" className="block size-(--fd-icon-size) -rotate-90">
        <circle cx="10" cy="10" r="8" fill="none" strokeWidth="3" className="stroke-border" />
        <circle
          ref={fill}
          cx="10"
          cy="10"
          r="8"
          fill="none"
          strokeWidth="3"
          strokeLinecap="round"
          pathLength={100}
          strokeDasharray="100 100"
          className={cn(
            "stroke-accent motion-reduce:hidden",
            filling
              ? "transition-[stroke-dashoffset] duration-(--duration) ease-linear motion-reduce:transition-none [stroke-dashoffset:0]"
              : "[stroke-dashoffset:var(--hold-from)]",
          )}
        />
      </svg>
    </div>
  );
}
