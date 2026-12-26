import { useSyncExternalStore } from "react";
import { mostDrawn } from "./scroll-scale.ts";

/** Zoom, or a window moved to another display, changes the ratio; a query answers only for the one it names. */
function subscribe(listener: () => void): () => void {
  if (typeof matchMedia === "undefined") return () => undefined;
  let query: MediaQueryList;
  const watch = () => {
    query = matchMedia(`(resolution: ${devicePixelRatio}dppx)`);
    query.addEventListener("change", changed);
  };
  const changed = () => {
    query.removeEventListener("change", changed);
    watch();
    listener();
  };
  watch();
  return () => query.removeEventListener("change", changed);
}

/** The highest a list may be drawn on this display, at this zoom. */
export function useMostDrawn(): number {
  return useSyncExternalStore(subscribe, () => mostDrawn(devicePixelRatio));
}
