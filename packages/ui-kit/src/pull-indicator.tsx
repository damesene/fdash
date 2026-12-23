import { RefreshCw } from "lucide-react";
import { cn } from "./cn.ts";

export type PullPhase = "idle" | "pulling" | "armed" | "refreshing";

export interface PullIndicatorProps {
  /**
   * - `idle`: hidden (it slides back up and fades when a pull ends, keeping its turn and the
   *   muted colour, so letting go below the threshold changes nothing at once either);
   * - `pulling`: follows the finger, muted, turned by `rotation`;
   * - `armed`: releasing refreshes; it stops turning and takes the accent colour;
   * - `refreshing`: rests at `offset` and spins until the listing arrives, keeping the armed colour
   *   and size and spinning on from `rotation`, so letting go changes nothing at once.
   */
  readonly phase: PullPhase;
  /** How far it has slid down from the top of the list, in CSS pixels. */
  readonly offset: number;
  /** How far it has turned, in degrees. */
  readonly rotation: number;
  /** The accessible name of the status, e.g. "Pull to refresh". */
  readonly label: string;
  /** What a screen reader hears (for example "Release to refresh"); empty while idle. */
  readonly text: string;
}

/**
 * The pull-to-refresh spinner (brief 11.7 item 10), like Android's swipe-refresh: a round arrow in
 * a small raised circle over the top of the list. Where it is and how far it turned come from the
 * app (web-core computes them); this component only draws them through custom properties. Place it
 * in a `relative` container over the list.
 */
export function PullIndicator({ phase, offset, rotation, label, text }: PullIndicatorProps) {
  const moving = phase === "pulling" || phase === "armed";
  return (
    <>
      <p role="status" aria-label={label} className="sr-only">
        {phase === "idle" ? "" : text}
      </p>
      <div
        aria-hidden="true"
        data-testid="pull-spinner"
        data-phase={phase}
        className={cn(
          "pointer-events-none absolute top-0 left-1/2 z-10 grid size-10 -translate-x-1/2 place-items-center rounded-full border border-border bg-surface shadow-md",
          "-mt-10 translate-y-(--pull)",
          // Following the finger must not lag; sliding back and settling are animated.
          moving ? "transition-[opacity,scale,color]" : "transition-[translate,opacity,scale,color]",
          "duration-200 motion-reduce:transition-none",
          phase === "idle" && "text-muted-fg opacity-0",
          phase === "pulling" && "text-muted-fg opacity-60",
          phase === "armed" && "scale-110 text-accent opacity-100",
          phase === "refreshing" && "scale-110 text-accent opacity-100",
        )}
        style={{ "--pull": `${offset}px`, "--pull-rotation": `${rotation}deg` }}
      >
        {/* The turn stays on the outer element; the spin runs inside it, so it starts from that turn. */}
        <span className="grid rotate-(--pull-rotation)">
          <span className={cn("grid", phase === "refreshing" && "animate-spin motion-reduce:animate-none")}>
            <RefreshCw className="size-(--fd-icon-size)" strokeWidth={2.5} />
          </span>
        </span>
      </div>
    </>
  );
}
