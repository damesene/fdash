import { edgeScrollStep } from "@fdash-app/ui-kit";
import { useEffect, useRef } from "react";

/** The list to scroll and where the finger is, or `null` when nothing scrolls now. */
export interface EdgeScrollProbe {
  readonly list: HTMLElement;
  readonly x: number;
  readonly y: number;
}

/**
 * While `active`, scrolls the list the finger is over when it rests near its top or bottom edge
 * (owner decision 2026-12-21: a touch drag stays in its list), once per animation frame, faster
 * nearer the edge (`edgeScrollStep`). `onScrolled` follows every step: the rows under the finger
 * changed, so the drop target is looked up again.
 */
export function useEdgeScroll(
  active: boolean,
  probe: () => EdgeScrollProbe | null,
  onScrolled: () => void,
): void {
  const latest = useRef({ probe, onScrolled });
  latest.current = { probe, onScrolled };

  useEffect(() => {
    if (!active) return undefined;
    let frame = 0;
    const tick = () => {
      const now = latest.current.probe();
      if (now !== null) {
        const box = now.list.getBoundingClientRect();
        // Only inside the list: above it the tab strip takes the finger (spring-loaded tabs).
        const inside = now.x >= box.left && now.x <= box.right && now.y >= box.top && now.y <= box.bottom;
        const step = inside ? edgeScrollStep(now.y, box.top, box.bottom) : 0;
        const before = now.list.scrollTop;
        if (step !== 0) now.list.scrollTop = before + step;
        if (now.list.scrollTop !== before) latest.current.onScrolled();
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [active]);
}
