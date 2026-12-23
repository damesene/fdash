import { cn } from "./cn.ts";

export interface ProgressBarProps {
  /** Accessible name, e.g. "Progress of Copy 2 items". */
  readonly label: string;
  /** Done fraction from 0 to 1; absent while unknown (an indeterminate bar). */
  readonly fraction?: number;
  readonly className?: string;
}

/** A thin progress bar in the app's colours (a `progressbar` with its value in percent). */
export function ProgressBar({ label, fraction, className }: ProgressBarProps) {
  const percent = fraction === undefined ? undefined : Math.round(Math.min(1, Math.max(0, fraction)) * 100);
  return (
    <span
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      className={cn("block h-1 w-full overflow-hidden rounded-full bg-border", className)}
    >
      <span
        className={cn(
          "block h-full rounded-full bg-accent",
          percent === undefined ? "w-1/3 animate-pulse motion-reduce:animate-none" : "w-(--progress)",
        )}
        style={{ "--progress": percent === undefined ? undefined : `${percent}%` }}
      />
    </span>
  );
}
