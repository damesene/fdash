import {
  ENABLED_MODULES,
  type PageSwipeTarget,
  pageAfterSwipe,
  pageAtRest,
  pageSettleOffset,
  planPageSettle,
  type StandIn,
  swipeStandIn,
} from "@fdash-app/web-core";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import {
  type TouchGestureHandlers,
  useTouchGestures,
} from "../../../features/gestures/use-touch-gestures.ts";

/** A page (`slot`) drawn as another (`target`) during a swipe that began on page `from`. */
interface ShownStandIn extends StandIn {
  readonly from: number;
}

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
  /** Where a swipe may bring in another page than the neighbour; default the enabled modules'. */
  readonly swipeTargets?: readonly PageSwipeTarget[];
}

/**
 * Horizontally paged views with CSS scroll-snap (`scroll-snap-type: x mandatory`, brief 11.7 item
 * 1). The browser pans only vertically here (`touch-action: pan-y`), so the gesture tracker decides
 * every horizontal movement: the direction lock, edge exclusion and selection mode keep a gesture
 * from paging. A swipe drags the pages with the finger; when it lifts, the pages glide on at the
 * finger's speed and slow down onto the page `pageAfterSwipe` (web-core) chose (`planPageSettle`),
 * so a release halfway never jumps. Snapping stays off until the glide ends, because turning it
 * back on mid-way makes the browser jump to the nearest page.
 * A swipe a feature module sends further (`swipeStandIn`; the edge swipe to "Bookmarks") is the
 * same swipe with the left neighbour standing in for the page it brings in, and coming to rest on
 * the stand-in shows that page (`pageAtRest`), which looks the same.
 * Pages away from the current one are empty placeholders, and the neighbours are inert.
 */
export function Pager(props: PagerProps) {
  const [element, setElement] = useState<HTMLElement | null>(null);
  const settling = useRef(false);
  const swipeBase = useRef<number | null>(null);
  // The page drawn as another during a swipe and its glide (web-core `swipeStandIn`), with the
  // page in view when the swipe began: it stands in only while that page is in view, so coming to
  // rest on it shows the other page without a frame of the tab in between.
  const [standIn, setStandIn] = useState<ShownStandIn | null>(null);
  const standInRef = useRef<ShownStandIn | null>(null);
  const placeStandIn = (next: ShownStandIn | null) => {
    standInRef.current = next;
    setStandIn(next);
  };
  const shown = standIn !== null && standIn.from === props.current ? standIn : null;
  const latest = useRef(props);
  latest.current = props;

  const width = () => element?.clientWidth ?? 0;

  const glide = useRef<number | null>(null);
  // Removes the listener that ends a glide early (a press outside the pages, see `settleOn`).
  const unlistenGlide = useRef<(() => void) | null>(null);

  const stopGlide = () => {
    if (glide.current !== null) cancelAnimationFrame(glide.current);
    glide.current = null;
    unlistenGlide.current?.();
    unlistenGlide.current = null;
  };

  const settleOn = (index: number, velocity: number) => {
    if (element === null) return;
    stopGlide();
    settling.current = true;
    const plan = planPageSettle(element.scrollLeft, index * width(), velocity);
    const finish = () => {
      stopGlide();
      element.scrollLeft = plan.to;
      element.removeAttribute("data-gliding");
      settling.current = false;
      const page = pageAtRest(index, standInRef.current);
      if (page === latest.current.current) placeStandIn(null);
      else latest.current.onSnap(page);
    };
    if (plan.duration === 0) {
      finish();
      return;
    }
    // A press anywhere outside the pages while they glide (a tab, a button) ends the glide at once,
    // so the swipe's page is shown before that press acts: a tab tapped mid-glide is not undone by
    // the glide coming to rest afterwards. A press on the pages catches them instead (a new swipe).
    const document = element.ownerDocument;
    const pressOutside = (event: Event) => {
      if (!element.contains(event.target as Node | null)) finish();
    };
    document.addEventListener("pointerdown", pressOutside, { capture: true });
    unlistenGlide.current = () =>
      document.removeEventListener("pointerdown", pressOutside, { capture: true });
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
      unlistenGlide.current?.();
    },
    [],
  );

  useTouchGestures(element, {
    ...props.gestures,
    onSwipeMove: (dx, fromLeftEdge) => {
      if (element === null) return;
      if (swipeBase.current === null) {
        // A new swipe catches the pages wherever a glide left them.
        stopGlide();
        settling.current = false;
        swipeBase.current = element.scrollLeft;
        const from = latest.current.current;
        const next = swipeStandIn(from, fromLeftEdge, props.swipeTargets ?? ENABLED_MODULES.swipeTargets);
        placeStandIn(next === null ? null : { ...next, from });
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

  // A stand-in ends once another page is in view (the swipe came to rest on it).
  useLayoutEffect(() => {
    if (standInRef.current !== null && standInRef.current.from !== props.current) placeStandIn(null);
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
            {near ? props.renderPage(index === shown?.slot ? shown.target : index) : null}
          </div>
        );
      })}
    </div>
  );
}
