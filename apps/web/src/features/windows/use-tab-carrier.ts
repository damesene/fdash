import type { OpenScreens, Platform, TabCarrier, TabJobs } from "@fdash-app/web-core";
import { useMemo } from "react";
import { useListPlaces } from "../panel/list-places-context.tsx";

/** What a window keeps of a tab besides its data, for the move to another window. */
export function useTabCarrier({
  open,
  tabJobs,
  platform,
}: {
  readonly open: OpenScreens;
  readonly tabJobs: TabJobs;
  readonly platform: Pick<Platform, "leaveField">;
}): TabCarrier {
  const places = useListPlaces();
  return useMemo(
    () => ({
      pack: async (tabId) => {
        const left = await open.handOver(tabId, () => platform.leaveField());
        if (left === undefined) return undefined;
        return { ...left, places: places?.ofTab(tabId) ?? [], jobs: [...tabJobs.ofTab(tabId)] };
      },
      stay: (tabId) => open.stay(tabId),
      release: (tabId) => {
        open.release(tabId);
        tabJobs.release(tabId);
      },
      receive: (tabId, { screen, places: carried, jobs }) => {
        if (screen !== undefined) open.receive(tabId, screen);
        places?.receive(tabId, carried);
        tabJobs.receive(tabId, jobs);
      },
    }),
    [open, tabJobs, platform, places],
  );
}
