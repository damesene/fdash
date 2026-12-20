import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { type TouchGestureHandlers, useTouchGestures } from "../features/gestures/use-touch-gestures.ts";

export interface PagerProps {
  readonly count: number;
  /** The page in view. */
  readonly current: number;
  readonly keyOf: (index: number) => string;
  /** Content of a page; only the page in view and its neighbours are rendered (brief 11.7 item 1). */
  readonly renderPage: (index: number) => ReactNode;
  readonly gestures: Omit<TouchGestureHandlers, "onSwipeMove" | "onSwipeEnd">;
  /** The pager came to rest on another page (a swipe, a trackpad, the keyboard scrolling it). */
  readonly onSnap: (index: number) => void;
}

/** Part of the width a swipe must cover to turn the page (or a quick flick). */
const TURN_FRACTION = 0.25;
const FLICK_PX_PER_MS = 0.4;
/** Longest wait for a smooth scroll to come to rest. */
const SETTLE_MS = 600;

/**
 * Horizontally paged views with CSS scroll-snap (`scroll-snap-type: x mandatory`, brief 11.7 item
 * 1). The browser pans only vertically here (`touch-action: pan-y`), so the gesture tracker decides
 * every horizontal movement: the direction lock, edge exclusion and selection mode keep a gesture
 * from paging. A swipe drags the pages with the finger, then a smooth scroll snaps to the page.
 * Pages away from the current one are empty placeholders, and the neighbours are inert.
 */
export function Pager(props: PagerProps) {
  const [element, setElement] = useState<HTMLElement | null>(null);
  const settling = useRef(false);
  const swipeBase = useRef<number | null>(null);
  const latest = useRef(props);
  latest.current = props;

  const width = () => element?.clientWidth ?? 0;

  const settleOn = (index: number) => {
    if (element === null) return;
    settling.current = true;
    const done = () => {
      if (!settling.current) return;
      settling.current = false;
      element.removeEventListener("scrollend", done);
      if (index !== latest.current.current) latest.current.onSnap(index);
    };
    element.addEventListener("scrollend", done);
    setTimeout(done, SETTLE_MS);
    element.scrollTo({ left: index * width(), behavior: "smooth" });
  };

  useTouchGestures(element, {
    ...props.gestures,
    onSwipeMove: (dx) => {
      if (element === null) return;
      if (swipeBase.current === null) {
        swipeBase.current = element.scrollLeft;
        // The pages follow the finger; snapping resumes when it lifts.
        element.style.scrollSnapType = "none";
      }
      element.scrollLeft = swipeBase.current - dx;
    },
    onSwipeEnd: (dx, velocity) => {
      if (element === null || swipeBase.current === null) return;
      swipeBase.current = null;
      element.style.scrollSnapType = "";
      const turn = Math.abs(dx) > width() * TURN_FRACTION || Math.abs(velocity) > FLICK_PX_PER_MS;
      const step = turn ? (dx < 0 ? 1 : -1) : 0;
      const target = Math.min(latest.current.count - 1, Math.max(0, latest.current.current + step));
      settleOn(target);
    },
  });

  // The page in view follows the model (a tab chosen in the strip, by key, or a new tab).
  useLayoutEffect(() => {
    if (element === null || settling.current || swipeBase.current !== null) return;
    const left = props.current * element.clientWidth;
    if (Math.abs(element.scrollLeft - left) > 1) element.scrollTo({ left, behavior: "instant" });
  });

  // Scrolling the pager otherwise (a trackpad, a mouse wheel) also turns pages.
  useLayoutEffect(() => {
    if (element === null) return undefined;
    const rest = () => {
      if (settling.current || swipeBase.current !== null || element.clientWidth === 0) return;
      const index = Math.round(element.scrollLeft / element.clientWidth);
      if (index !== latest.current.current) latest.current.onSnap(index);
    };
    element.addEventListener("scrollend", rest);
    return () => element.removeEventListener("scrollend", rest);
  }, [element]);

  return (
    <div ref={setElement} className="fd-pager">
      {Array.from({ length: props.count }, (_, index) => {
        const near = Math.abs(index - props.current) <= 1;
        const inView = index === props.current;
        return (
          <div
            key={props.keyOf(index)}
            className="fd-page"
            aria-hidden={inView ? undefined : true}
            inert={!inView}
          >
            {near ? props.renderPage(index) : null}
          </div>
        );
      })}
    </div>
  );
}
