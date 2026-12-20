import { type MouseEvent, type PointerEvent, useEffect, useRef, useState } from "react";

/** How long a finger rests on a control before its tooltip shows (the long-press time). */
const TIP_PRESS_MS = 500;
/** How long the tooltip stays after the finger lifts. */
const TIP_LINGER_MS = 1500;

interface PressTipHandlers {
  readonly onPointerDown: (event: PointerEvent<HTMLButtonElement>) => void;
  readonly onPointerUp: (event: PointerEvent<HTMLButtonElement>) => void;
  readonly onPointerCancel: (event: PointerEvent<HTMLButtonElement>) => void;
  readonly onPointerLeave: (event: PointerEvent<HTMLButtonElement>) => void;
  readonly onClickCapture: (event: MouseEvent<HTMLButtonElement>) => void;
  readonly onContextMenu: (event: MouseEvent<HTMLButtonElement>) => void;
}

/** Handlers the control already has; the tooltip's run first, then these. */
type OwnHandlers = Partial<Readonly<Record<keyof PressTipHandlers, ((event: never) => void) | undefined>>>;

/**
 * A tooltip for touch (a long-press on an icon shows its name, as phones do): a finger held for
 * {@link TIP_PRESS_MS} shows it, and that press does not click. A mouse uses the native tooltip.
 */
export function usePressTip(own: OwnHandlers): {
  readonly shown: boolean;
  readonly handlers: PressTipHandlers;
} {
  const [shown, setShown] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const swallowClick = useRef(false);
  useEffect(() => () => clearTimeout(timer.current), []);

  const stop = (linger: boolean) => {
    clearTimeout(timer.current);
    timer.current = linger ? setTimeout(() => setShown(false), TIP_LINGER_MS) : undefined;
    if (!linger) setShown(false);
  };
  const call = <E>(handler: ((event: never) => void) | undefined, event: E) =>
    (handler as ((event: E) => void) | undefined)?.(event);

  return {
    shown,
    handlers: {
      onPointerDown: (event) => {
        swallowClick.current = false;
        if (event.pointerType === "touch") {
          clearTimeout(timer.current);
          timer.current = setTimeout(() => {
            swallowClick.current = true;
            setShown(true);
          }, TIP_PRESS_MS);
        }
        call(own.onPointerDown, event);
      },
      onPointerUp: (event) => {
        stop(swallowClick.current);
        call(own.onPointerUp, event);
      },
      onPointerCancel: (event) => {
        stop(false);
        call(own.onPointerCancel, event);
      },
      onPointerLeave: (event) => {
        if (!swallowClick.current) stop(false);
        call(own.onPointerLeave, event);
      },
      onClickCapture: (event) => {
        if (swallowClick.current) {
          swallowClick.current = false;
          event.preventDefault();
          event.stopPropagation();
        }
        call(own.onClickCapture, event);
      },
      onContextMenu: (event) => {
        // A long-press would open the browser's context menu on some phones.
        if (swallowClick.current || shown) event.preventDefault();
        call(own.onContextMenu, event);
      },
    },
  };
}
