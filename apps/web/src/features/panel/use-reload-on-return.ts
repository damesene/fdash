import { INITIAL_WINDOW_RETURN, nextWindowReturn, type Platform } from "@fdash-app/web-core";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { listingsQueryKey } from "./listing-queries.ts";
import { rootsQueryKey } from "./use-panel-view.ts";

/**
 * Loads the listings and roots shown now again when the user comes back to fdash (web-core
 * `nextWindowReturn` decides when), as another program may have changed them. Everything else is kept
 * current by the core's live events. The rows shown stay until the new ones are there, and a
 * request already running is left to finish.
 */
export function useReloadOnReturn(platform: Pick<Platform, "onWindowSignal" | "now">): void {
  const queryClient = useQueryClient();
  useEffect(() => {
    let state = INITIAL_WINDOW_RETURN;
    return platform.onWindowSignal((signal) => {
      const outcome = nextWindowReturn(state, signal, platform.now());
      state = outcome.state;
      if (!outcome.reload) return;
      for (const queryKey of [listingsQueryKey, rootsQueryKey]) {
        void queryClient.invalidateQueries({ queryKey }, { cancelRefetch: false });
      }
    });
  }, [platform, queryClient]);
}
