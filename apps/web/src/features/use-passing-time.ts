import { useCallback, useEffect, useRef, useState } from "react";

/** The time a hook renders with, and how to read the clock again. */
export interface PassingTime {
  /** When the clock was last read (milliseconds). */
  readonly time: number;
  /** Reads the clock now, renders with that time and returns it. */
  readonly look: () => number;
}

/**
 * The time for things that show for a while: renders again when the next of them is due.
 * `nextChange` tells how many milliseconds after the given time that is (`undefined`: nothing is
 * due); `now` is the injected clock (`Platform.now`). Every look at the clock sets the timer anew,
 * also when the time or the wait is the same number as before: the next thing may be due after just
 * as long as the last one, and a timer may fire before the clock has moved.
 */
export function usePassingTime(
  now: () => number,
  nextChange: (time: number) => number | undefined,
): PassingTime {
  const [looked, setLooked] = useState(() => ({ at: now() }));
  const clock = useRef(now);
  clock.current = now;

  const look = useCallback(() => {
    const at = clock.current();
    setLooked({ at });
    return at;
  }, []);

  const wait = nextChange(looked.at);
  const due = wait === undefined ? undefined : looked.at + wait;
  // `looked` is a new object on every look, which is what sets the timer anew.
  useEffect(() => {
    if (due === undefined) return;
    const timer = setTimeout(look, Math.max(0, due - looked.at));
    return () => clearTimeout(timer);
  }, [looked, due, look]);

  return { time: looked.at, look };
}
