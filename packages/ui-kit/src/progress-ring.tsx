import { cn } from "./cn.ts";

export interface ProgressRingProps {
  /** Done fraction from 0 to 1; absent while unknown (a turning arc). */
  readonly fraction?: number;
  /** Names the ring as an image; without it the ring is decoration (the control around it says it). */
  readonly label?: string;
  readonly className?: string;
}

/**
 * A small ring that fills clockwise with progress, sized like an icon (`--fd-icon-size`). Usually
 * decoration: the control around it names the progress in words.
 */
export function ProgressRing({ fraction, label, className }: ProgressRingProps) {
  const known = fraction !== undefined;
  const percent = known ? Math.round(Math.min(1, Math.max(0, fraction)) * 100) : 25;
  return (
    <svg
      viewBox="0 0 20 20"
      role="img"
      aria-label={label}
      aria-hidden={label === undefined ? true : undefined}
      className={cn("size-(--fd-icon-size) shrink-0 -rotate-90", !known && "animate-spin", className)}
    >
      <circle cx="10" cy="10" r="8" fill="none" strokeWidth="3" className="stroke-border" />
      <circle
        cx="10"
        cy="10"
        r="8"
        fill="none"
        strokeWidth="3"
        strokeLinecap="round"
        pathLength={100}
        strokeDasharray={`${percent} 100`}
        className="stroke-accent"
      />
    </svg>
  );
}
