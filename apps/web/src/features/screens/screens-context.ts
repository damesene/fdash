import type {
  MouseSelection,
  OpenScreens,
  ScreenClient,
  ScreenOption,
  ScreenSplits,
} from "@fdash-app/web-core";
import { createContext, useContext, useSyncExternalStore } from "react";

/** The described screens of plugins in this window (ADR-0050), for the tabs that show them. */
export interface ScreensView {
  readonly screenOf: (pageId: string) => ScreenOption | undefined;
  readonly open: OpenScreens;
  /** The device setting "Mouse selection", which tables follow too. */
  readonly mouse: MouseSelection;
  readonly splits: ScreenSplits;
}

const ScreensContext = createContext<ScreensView | null>(null);

export const ScreensProvider = ScreensContext.Provider;

/** The screen a page id names; `undefined` for a page that is a frame, and in a window without screens. */
export function useScreenOf(pageId: string | undefined): ScreenOption | undefined {
  const view = useContext(ScreensContext);
  return pageId === undefined ? undefined : view?.screenOf(pageId);
}

/** What a click selects in a table. */
export function useScreenMouse(): MouseSelection {
  const view = useContext(ScreensContext);
  if (view === null) throw new Error("useScreenMouse must be used inside ScreensProvider");
  return view.mouse;
}

/** The borders the user moved, by `Drawing.screenKey`. */
export function useScreenSplits(): ScreenSplits {
  const view = useContext(ScreensContext);
  if (view === null) throw new Error("useScreenSplits must be used inside ScreensProvider");
  return view.splits;
}

/** What keeps the screen of a tab open; `undefined` until it started. */
export function useScreenClient(tabId: string): ScreenClient | undefined {
  const view = useContext(ScreensContext);
  if (view === null) throw new Error("useScreenClient must be used inside ScreensProvider");
  return useSyncExternalStore(view.open.subscribe, () => view.open.clientOf(tabId));
}
