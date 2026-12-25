import { useCallback, useEffect, useLayoutEffect, useState } from "react";
import { useFrameDesk } from "./frame-desk-context.ts";

export interface FrameSlotProps {
  readonly tabId: string;
  /** The page hands the focus back (Tab past its last control). */
  readonly onFocusLeave: () => void;
}

/**
 * The empty place of a tab's page in a view: it fills what a column leaves and tells the desk where
 * that is. A box that moves without changing its size is not seen by a `ResizeObserver`, so the
 * place is told again whenever the view is drawn and when the window's size changes.
 */
export function FrameSlot({ tabId, onFocusLeave }: FrameSlotProps) {
  const desk = useFrameDesk();
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const place = useCallback(() => {
    if (box === null) return;
    const { x, y, width, height } = box.getBoundingClientRect();
    desk.place(tabId, { x, y, width, height });
  }, [box, desk, tabId]);

  useLayoutEffect(place);
  useEffect(() => {
    const view = box?.ownerDocument.defaultView;
    if (box === null || view == null) return undefined;
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
    observer?.observe(box);
    view.addEventListener("resize", place);
    return () => {
      observer?.disconnect();
      view.removeEventListener("resize", place);
    };
  }, [box, place]);
  useEffect(() => desk.onFocusLeave(tabId, onFocusLeave), [desk, tabId, onFocusLeave]);

  return <div ref={setBox} className="min-h-0 w-full flex-1" />;
}
