import { createContext, useCallback, useContext, useEffect, useRef } from "react";

/**
 * How long after an Enter a repeat of it still counts as the same key held down: a little more than the longest
 * delay before the first repeat in the keyboard settings of Windows (1 s). With a longer delay, which other
 * systems and tools can set, the first repeat counts as a new press.
 */
export const HELD_KEY_GAP_MS = 1100;

/** Whether the Enter key-down being handled is the repeat of a held key. */
type IsHeldEnter = (event: Pick<Event, "timeStamp"> & { readonly repeat: boolean }) => boolean;

/** Provided by `UiRoot`; without one the browser's word is taken. */
export const HeldEnterContext = createContext<IsHeldEnter>((event) => event.repeat);

/**
 * Tells the repeats of a held Enter from new presses, for the whole document. `event.repeat` alone cannot: a macro
 * key that sends a key-down without a key-up leaves the key down for the system, which then calls every later
 * press a repeat. A held key goes on without a gap, so what counts is the time since the last Enter key-down,
 * wherever it was: the one that opened a dialog is seen although the dialog was not there yet.
 */
export function useHeldEnterWatch(document: Document | undefined): IsHeldEnter {
  const held = useRef(false);
  useEffect(() => {
    if (document === undefined) return undefined;
    let last = Number.NEGATIVE_INFINITY;
    const watch = (event: KeyboardEvent) => {
      if (event.key !== "Enter") {
        // Another key ends the repeats of a held one, so the next Enter is a new press.
        held.current = false;
        last = Number.NEGATIVE_INFINITY;
        return;
      }
      held.current = event.repeat && event.timeStamp - last <= HELD_KEY_GAP_MS;
      last = event.timeStamp;
    };
    // Capturing: it runs before the handlers that ask.
    document.addEventListener("keydown", watch, true);
    return () => document.removeEventListener("keydown", watch, true);
  }, [document]);
  return useCallback(() => held.current, []);
}

export function useIsHeldEnter(): IsHeldEnter {
  return useContext(HeldEnterContext);
}
