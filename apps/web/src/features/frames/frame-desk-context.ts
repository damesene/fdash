import { createContext, useContext, useEffect, useState, useSyncExternalStore } from "react";
import type { DeskState, FrameCover, FrameDesk } from "./frame-desk.ts";

const DeskContext = createContext<FrameDesk | null>(null);

export const FrameDeskProvider = DeskContext.Provider;

export function useFrameDesk(): FrameDesk {
  const desk = useContext(DeskContext);
  if (desk === null) throw new Error("useFrameDesk must be used inside FrameDeskProvider");
  return desk;
}

export function useDeskState(desk: FrameDesk): DeskState {
  return useSyncExternalStore(desk.subscribe, desk.getState);
}

/** While the calling component is mounted, it lies over the pages in this way (`null`: not at all). */
export function useFrameCover(cover: FrameCover | null): void {
  // Without a desk there are no pages to keep out of the way (a part of the app shown alone).
  const desk = useContext(DeskContext);
  const [owner] = useState(() => ({}));
  useEffect(() => {
    desk?.cover(owner, cover);
    return () => desk?.cover(owner, null);
  }, [desk, owner, cover]);
}

/** The id of the element of a tab's page. */
export function frameElementId(tabId: string): string {
  return `page-of-${tabId}`;
}

/** Whether a tab has a page now, whether it did not start, and how to load it again. */
export function useFrameStatus(tabId: string): {
  readonly live: boolean;
  readonly failed: boolean;
  readonly retry: () => void;
} {
  const desk = useFrameDesk();
  const { keeper, failed } = useDeskState(desk);
  const frame = keeper.frames.find((candidate) => candidate.key.tabId === tabId);
  return {
    live: frame !== undefined,
    failed: frame !== undefined && failed.has(frame.id),
    retry: () => desk.retry(tabId),
  };
}
