import type { TabInsertion } from "@fdash-app/web-core";
import { createContext, useContext } from "react";

/** How a tab drag started: a mouse or pen after moving a few pixels, a finger after a long-press. */
export type TabDragPointer = "mouse" | "touch";

/**
 * What a tab strip needs from the running tab drag (owner decision 2026-12-22): where to draw the
 * insertion marker and which tab is dragged, and the calls its gestures make. Strips register their
 * element, so the drag finds the strip under the pointer.
 */
export interface TabDrag {
  /** The tab dragged now, `null` while no tab is dragged. */
  readonly draggedTabId: string | null;
  readonly insertion: TabInsertion | null;
  readonly strip: (key: string, element: HTMLElement | null) => void;
  readonly begin: (tabId: string, pointer: TabDragPointer) => void;
  /** The pointer is at a point; `copy`: Ctrl is held. */
  readonly move: (x: number, y: number, copy: boolean) => void;
  readonly end: (x: number, y: number, copy: boolean) => void;
  /** A strip scrolled under the resting pointer: look again at what is under it. */
  readonly refresh: () => void;
  readonly cancel: () => void;
}

const NONE: TabDrag = {
  draggedTabId: null,
  insertion: null,
  strip: () => undefined,
  begin: () => undefined,
  move: () => undefined,
  end: () => undefined,
  refresh: () => undefined,
  cancel: () => undefined,
};

export const TabDragContext = createContext<TabDrag>(NONE);

export function useTabDrag(): TabDrag {
  return useContext(TabDragContext);
}
