import { cn } from "./cn.ts";

/**
 * A small dot that says something behind a control waits for the user (brief 11.11: plugin
 * changes before a restart). Decorative: the control carries the same note as its description.
 */
export function AttentionDot({ className }: { readonly className?: string }) {
  return <span aria-hidden="true" className={cn("size-2 shrink-0 rounded-full bg-accent", className)} />;
}
