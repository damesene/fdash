import { cn } from "./cn.ts";

export interface TagProps {
  /** The word shown ("Phone", "Built in"), read out where it stands. */
  readonly text: string;
  /**
   * `accent`: something differs here (a value of the phone's own), filled; `neutral`: a plain fact (a built-in
   * plugin), an outline without a fill, so the two are told apart by their shape and not by colour alone; `attention`: something to look at before going on.
   */
  readonly tone: "accent" | "neutral" | "attention";
}

const TONE = {
  accent: "border-transparent bg-selected-bg text-fg",
  neutral: "border-control-border text-muted-fg",
  attention: "border-job-partial-fg text-job-partial-fg",
} as const;

/** A small word that marks what it follows (the name of a setting or of a plugin). It never shrinks or wraps. */
export function Tag({ text, tone }: TagProps) {
  return (
    <span
      className={cn(
        "inline-block shrink-0 rounded-sm border px-1 text-meta leading-tight font-normal whitespace-nowrap",
        TONE[tone],
      )}
    >
      {text}
    </span>
  );
}
