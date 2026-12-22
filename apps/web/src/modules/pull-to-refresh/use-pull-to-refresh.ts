import { type PullIndicatorState, type PullProgress, pullIndicator } from "@fdash-app/web-core";
import { useCallback, useEffect, useRef, useState } from "react";

/** A refresh whose request has not started by then is taken as done (it was served at once). */
const START_TIMEOUT_MS = 1000;

export interface PullToRefresh {
  readonly indicator: PullIndicatorState;
  /** Feed of the finger's pull (`PullFeed`). */
  readonly onPull: (pull: PullProgress | null) => void;
  /** Released past the threshold (`PullFeed`); the same function while `refresh` is. */
  readonly onRefresh: () => void;
}

/**
 * Pull to refresh for the shown list (brief 11.7 item 10): the spinner follows the pull, and once
 * released past the threshold it spins until the listing request (`fetching`) has run and ended.
 */
export function usePullToRefresh(fetching: boolean, refresh: () => void): PullToRefresh {
  const [pull, setPull] = useState<PullProgress | null>(null);
  const [state, setState] = useState<"none" | "waiting" | "running">("none");
  // The last turn the finger gave it: the refresh spin starts there instead of at 0 degrees.
  const lastRotation = useRef(0);
  const [releasedRotation, setReleasedRotation] = useState(0);
  const onPull = useCallback((next: PullProgress | null) => {
    if (next !== null) lastRotation.current = next.rotation;
    else setReleasedRotation(lastRotation.current);
    setPull(next);
  }, []);
  useEffect(() => {
    if (state === "waiting" && fetching) setState("running");
    else if (state === "running" && !fetching) setState("none");
  }, [state, fetching]);
  useEffect(() => {
    if (state !== "waiting") return undefined;
    const timer = setTimeout(() => setState((now) => (now === "waiting" ? "none" : now)), START_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [state]);
  const onRefresh = useCallback(() => {
    setReleasedRotation(lastRotation.current);
    setState("waiting");
    refresh();
  }, [refresh]);
  return { indicator: pullIndicator(pull, state !== "none", releasedRotation), onPull, onRefresh };
}
