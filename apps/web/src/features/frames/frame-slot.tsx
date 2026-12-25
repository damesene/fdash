import { type ReactNode, type RefObject, useCallback, useEffect, useLayoutEffect, useState } from "react";
import { frameElementId, useFrameDesk, useFrameStatus } from "./frame-desk-context.ts";

export interface FrameSlotProps {
  readonly tabId: string;
  /** The name of the page, for the stop that hands it the focus. */
  readonly label: string;
  /**
   * Tab may stop here and goes on into the page. Off after the page handed the focus back, else Tab
   * would never get past it.
   */
  readonly enterable: boolean;
  /** The page hands the focus back (Tab past its last control). */
  readonly onFocusLeave: () => void;
  /** The place itself: the focus put on it goes on into the page, once that can take it. */
  readonly placeRef: RefObject<HTMLDivElement | null>;
  /** What is seen here while no page is over it. */
  readonly children?: ReactNode;
}

/**
 * The empty place of a tab's page in a view: it fills what a column leaves and tells the desk where
 * that is. A box that moves without changing its size is not seen by a `ResizeObserver`, so the
 * place is told again whenever the view is drawn, when something scrolls and when the window's size
 * changes. In the Tab order it stands for the page, whose frame is elsewhere in the document.
 */
export function FrameSlot({ tabId, label, enterable, onFocusLeave, placeRef, children }: FrameSlotProps) {
  const desk = useFrameDesk();
  const { live } = useFrameStatus(tabId);
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const place = useCallback(() => {
    if (box === null) return;
    const { x, y, width, height } = box.getBoundingClientRect();
    desk.place(tabId, { x, y, width, height });
  }, [box, desk, tabId]);

  const made = useCallback(
    (element: HTMLDivElement | null) => {
      placeRef.current = element;
      setBox(element);
    },
    [placeRef],
  );

  useLayoutEffect(place);
  // Once more after the layout effects of what is around it: the phone's pager scrolls in one.
  useEffect(place);
  useEffect(() => {
    const view = box?.ownerDocument.defaultView;
    if (box === null || view == null) return undefined;
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
    observer?.observe(box);
    view.addEventListener("resize", place);
    view.addEventListener("scroll", place, true);
    return () => {
      observer?.disconnect();
      view.removeEventListener("resize", place);
      view.removeEventListener("scroll", place, true);
    };
  }, [box, place]);
  useEffect(() => desk.onFocusLeave(tabId, onFocusLeave), [desk, tabId, onFocusLeave]);

  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset groups form controls; this stands for the page.
    <div
      ref={made}
      role="group"
      aria-label={label}
      {...(live ? { "aria-owns": frameElementId(tabId) } : {})}
      tabIndex={live && enterable ? 0 : -1}
      onFocus={(event) => desk.focusPage(tabId, event.currentTarget)}
      className="grid min-h-0 w-full flex-1 place-content-center outline-none"
    >
      {children}
    </div>
  );
}
