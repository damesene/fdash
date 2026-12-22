import { cn } from "./cn.ts";

/**
 * Where a dragged tab will go (owner decision 2026-12-22): an accent bar along one edge of the tab
 * it would be placed before or after, drawn inside that tab's frame so nothing moves while the
 * pointer goes over the strip. Decorative: the move is announced when it happens.
 */
export function TabInsertionMarker({ side }: { readonly side: "before" | "after" }) {
  return (
    <span
      aria-hidden="true"
      data-testid="tab-insertion-marker"
      data-side={side}
      className={cn(
        "pointer-events-none absolute inset-y-0 z-2 w-(--fd-tab-insert-width) bg-tab-insert",
        side === "before" ? "left-0" : "right-0",
      )}
    />
  );
}
