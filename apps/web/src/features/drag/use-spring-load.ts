import { IDLE_SPRING_LOAD, type SpringLoadInput, springLoad } from "@fdash-app/web-core";
import { useCallback, useEffect, useRef } from "react";

/** What the drag layer reports to the spring-loaded switch on every move; `null`: no drag. */
export type SpringLoadFeed = Omit<SpringLoadInput, "now"> | null;

/**
 * Spring-loaded tabs of a touch drag (owner decision 2026-12-21): feeds web-core's `springLoad`
 * with what is under the finger and the time (`now`, the platform clock), and again when the
 * finger rests until the hold may end; `onOpen` switches to the tab. Returns the feed.
 */
export function useSpringLoad(
  now: () => number,
  onOpen: (tabId: string) => void,
): (input: SpringLoadFeed) => void {
  const state = useRef(IDLE_SPRING_LOAD);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const latest = useRef({ now, onOpen });
  latest.current = { now, onOpen };

  const feed = useCallback((input: SpringLoadFeed) => {
    clearTimeout(timer.current);
    if (input === null) {
      state.current = IDLE_SPRING_LOAD;
      return;
    }
    const at = latest.current.now();
    const step = springLoad(state.current, { ...input, now: at });
    state.current = step.state;
    if (step.open !== null) latest.current.onOpen(step.open);
    if (step.wakeAt !== null) timer.current = setTimeout(() => feed(input), Math.max(0, step.wakeAt - at));
  }, []);

  useEffect(() => () => clearTimeout(timer.current), []);
  return feed;
}
