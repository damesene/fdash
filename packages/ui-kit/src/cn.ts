import { type ClassValue, clsx } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

/**
 * The spacing and text sizes `theme.css` adds (`--spacing-*`, `--text-*`). tailwind-merge only
 * knows Tailwind's own scale, so without them `size-row-icon` and a later `size-[1lh]` would both
 * stay and the stylesheet's order, not the caller, would decide. A test compares this list with
 * `theme.css`.
 */
const THEME_SPACING = [
  "control",
  "row",
  "hit",
  "row2",
  "row-icon",
  "row-icon-hit",
  "bar",
  "strip",
  "pathbar",
  "app-icon",
  "icon-badge",
  "line-pad",
  "key-pad",
  "banner-pad",
  "inline-icon",
  "text-area",
] as const;
const THEME_TEXT = ["name", "meta"] as const;

const merge = extendTailwindMerge({
  extend: { theme: { spacing: [...THEME_SPACING], text: [...THEME_TEXT] } },
});

/** Joins class names and lets a later Tailwind utility override an earlier one (shadcn/ui style). */
export function cn(...inputs: readonly ClassValue[]): string {
  return merge(clsx(inputs));
}
