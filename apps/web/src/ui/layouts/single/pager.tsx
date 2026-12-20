import { pageAfterSwipe, pageSettleOffset, planPageSettle } from "@fdash/web-core";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import {
  type TouchGestureHandlers,
  useTouchGestures,
} from "../../../features/gestures/use-touch-gestures.ts";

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

/**
 * Horizontally paged views with CSS scroll-snap (`scroll-snap-type: x mandatory`, brief 11.7 item
 * 1). The browser pans only vertically here (`touch-action: pan-y`), so the gesture tracker decides
 * every horizontal movement: the direction lock, edge exclusion and selection mode keep a gesture
 * from paging. A swipe drags the pages with the finger; when it lifts, the pages glide on at the
 * finger's speed and slow down onto the page `pageAfterSwipe` (web-core) chose (`planPageSettle`),
 * so a release halfway never jumps. Snapping stays off until the glide ends, because turning it
 * back on mid-way makes the browser jump to the nearest page.
 * Pages away from the current one are empty placeholders, and the neighbours are inert.
 */
export function Pager(props: PagerProps) {
  const [element, setElement] = useState<HTMLElement | null>(null);
  const settling = useRef(false);
  const swipeBase = useRef<number | null>(null);
  const latest = useRef(props);
  latest.current = props;

  const width = () => element?.clientWidth ?? 0;

  const glide = useRef<number | null>(null);

  const stopGlide = () => {
    if (glide.current !== null) cancelAnimationFrame(glide.current);
    glide.current = null;
  };

  const settleOn = (index: number, velocity: number) => {
    if (element === null) return;
    stopGlide();
    settling.current = true;
    const plan = planPageSettle(element.scrollLeft, index * width(), velocity);
    const finish = () => {
      glide.current = null;
      element.scrollLeft = plan.to;
      element.removeAttribute("data-gliding");
      settling.current = false;
      if (index !== latest.current.current) latest.current.onSnap(index);
    };
    if (plan.duration === 0) {
      finish();
      return;
    }
    let start: number | null = null;
    const frame = (now: number) => {
      start ??= now;
      const elapsed = now - start;
      if (elapsed >= plan.duration) {
        finish();
        return;
      }
      element.scrollLeft = pageSettleOffset(plan, elapsed);
      glide.current = requestAnimationFrame(frame);
    };
    glide.current = requestAnimationFrame(frame);
  };

  // A glide never outlives the pager.
  useLayoutEffect(
    () => () => {
      if (glide.current !== null) cancelAnimationFrame(glide.current);
    },
    [],
  );

  useTouchGestures(element, {
    ...props.gestures,
    onSwipeMove: (dx) => {
      if (element === null) return;
      if (swipeBase.current === null) {
        // A new swipe catches the pages wherever a glide left them.
        stopGlide();
        settling.current = false;
        swipeBase.current = element.scrollLeft;
        // The pages follow the finger; snapping resumes when the glide after it ends
        // (`data-gliding` turns `scroll-snap-type` off through the `data-gliding:snap-none` class).
        element.setAttribute("data-gliding", "");
      }
      element.scrollLeft = swipeBase.current - dx;
    },
    onSwipeEnd: (dx, velocity) => {
      if (element === null || swipeBase.current === null) return;
      swipeBase.current = null;
      const { current, count } = latest.current;
      settleOn(pageAfterSwipe({ current, count, dx, velocity, width: width() }), velocity);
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
    <div
      ref={setElement}
      className="flex min-h-0 touch-pan-y snap-x snap-mandatory data-gliding:snap-none overflow-x-auto overflow-y-hidden overscroll-x-contain [scrollbar-width:none]"
    >
      {Array.from({ length: props.count }, (_, index) => {
        const near = Math.abs(index - props.current) <= 1;
        const inView = index === props.current;
        return (
          <div
            key={props.keyOf(index)}
            className="grid min-h-0 w-full min-w-0 flex-[0_0_100%] snap-start snap-always"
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
