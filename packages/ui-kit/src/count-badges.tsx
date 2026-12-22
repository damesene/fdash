import { cva } from "class-variance-authority";
import { cn } from "./cn.ts";

/** A count on a control (the header's jobs button): `danger` draws it in the error colour. */
export interface CountBadge {
  readonly count: number;
  readonly tone: "default" | "danger";
}

const badge = cva(
  "inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-meta leading-none",
  {
    variants: {
      tone: { default: "bg-accent text-accent-fg", danger: "bg-danger text-danger-fg" },
    },
  },
);

const group = cva("pointer-events-none flex gap-0.5", {
  variants: {
    /** `overlay`: on the top-right corner of an icon button; `inline`: after a button's text. */
    placement: { overlay: "absolute -top-1 -right-1", inline: "" },
  },
});

/**
 * Small counts drawn on a button, e.g. "3" jobs pending and "1" failed in red. Hidden from
 * assistive technology: the button's accessible name says what they count. Draws nothing without
 * counts.
 */
export function CountBadges({
  badges,
  placement,
}: {
  readonly badges: readonly CountBadge[];
  readonly placement: "overlay" | "inline";
}) {
  if (badges.length === 0) return null;
  return (
    <span aria-hidden="true" className={group({ placement })}>
      {badges.map((item) => (
        <span
          key={item.tone}
          data-testid="count-badge"
          data-tone={item.tone}
          className={cn(badge({ tone: item.tone }))}
        >
          {item.count}
        </span>
      ))}
    </span>
  );
}
