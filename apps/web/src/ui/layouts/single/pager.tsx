import {
  type DrawerSwipe,
  ENABLED_MODULES,
  pageAfterSwipe,
  pageSettleOffset,
  planPageSettle,
  swipeOpensDrawer,
} from "@fdash-app/web-core";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import {
  type TouchGestureHandlers,
  useTouchGestures,
} from "../../../features/gestures/use-touch-gestures.ts";

/** A finger pulling the places drawer (its offset from where the drawer rests, in pixels). */
export interface DrawerFinger {
  readonly move: (dx: number) => void;
  /** The finger lifted (`velocity` in pixels per millisecond); `0, 0` when it was cancelled. */
  readonly end: (dx: number, velocity: number) => void;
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
  /** The pages begin to follow a finger, or came to rest again. */
  readonly onMoving?: (moving: boolean) => void;
  /** Where a swipe to the right pulls in the places drawer instead (`swipeOpensDrawer`). */
  readonly drawer?: DrawerFinger;
  /** Which swipes besides those on the first page pull in the drawer; default the enabled modules'. */
  readonly drawerSwipes?: readonly DrawerSwipe[];
}

/**
 * Horizontally paged views with CSS scroll-snap (`scroll-snap-type: x mandatory`, brief 11.7 item
 * 1). The browser pans only vertically here (`touch-action: pan-y`), so the gesture tracker decides
 * every horizontal movement: the direction lock, edge exclusion and selection mode keep a gesture
 * from paging. A swipe drags the pages with the finger; when it lifts, the pages glide on at the
 * finger's speed and slow down onto the page `pageAfterSwipe` (web-core) chose (`planPageSettle`),
 * so a release halfway never jumps. Snapping stays off until the glide ends, because turning it
 * back on mid-way makes the browser jump to the nearest page.
 * A swipe to the right on the first page, or one a feature module claims (the edge swipe), moves
 * the places drawer instead of the pages (`swipeOpensDrawer`, owner decision 2026-12-22).
 * Pages away from the current one are empty placeholders, and the neighbours are inert.
 */
export function Pager(props: PagerProps) {
  const [element, setElement] = useState<HTMLElement | null>(null);
  const settling = useRef(false);
  const swipeBase = useRef<number | null>(null);
  // The running swipe moves the drawer, not the pages.
  const pulling = useRef(false);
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
      latest.current.onMoving?.(false);
      if (index !== latest.current.current) latest.current.onSnap(index);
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
      const { drawer, drawerSwipes, current } = latest.current;
      if (pulling.current) {
        drawer?.move(dx);
        return;
      }
      if (swipeBase.current === null) {
        const swipe = { current, fromLeftEdge, dx };
        if (drawer !== undefined && swipeOpensDrawer(swipe, drawerSwipes ?? ENABLED_MODULES.drawerSwipes)) {
          pulling.current = true;
          drawer.move(dx);
          return;
        }
        // A new swipe catches the pages wherever a glide left them.
        stopGlide();
        settling.current = false;
        swipeBase.current = element.scrollLeft;
        // The pages follow the finger; snapping resumes when the glide after it ends
        // (`data-gliding` turns `scroll-snap-type` off through the `data-gliding:snap-none` class).
        element.setAttribute("data-gliding", "");
        latest.current.onMoving?.(true);
      }
      element.scrollLeft = swipeBase.current - dx;
    },
    onSwipeEnd: (dx, velocity) => {
      if (pulling.current) {
        pulling.current = false;
        latest.current.drawer?.end(dx, velocity);
        return;
      }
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
      className="flex min-h-0 touch-pan-y touch-pinch-zoom snap-x snap-mandatory data-gliding:snap-none overflow-x-auto overflow-y-hidden overscroll-x-contain [scrollbar-width:none]"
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
