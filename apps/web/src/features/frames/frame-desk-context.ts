import { createContext, useContext, useSyncExternalStore } from "react";
import type { DeskState, FrameDesk } from "./frame-desk.ts";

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

/** Whether the page of a tab did not start, and how to load it again. */
export function useFrameStatus(tabId: string): { readonly failed: boolean; readonly retry: () => void } {
  const desk = useFrameDesk();
  const { keeper, failed } = useDeskState(desk);
  const frame = keeper.frames.find((candidate) => candidate.key.tabId === tabId);
  return { failed: frame !== undefined && failed.has(frame.id), retry: () => desk.retry(tabId) };
}
