import type { InputMode, OpenScreens, ScreenClient, ScreenOption } from "@fdash-app/web-core";
import { createContext, useContext, useSyncExternalStore } from "react";

/** The borders to the details that the user moved on this device, by `Drawing.screenKey`. */
export interface ScreenSplits {
  readonly shares: Readonly<Record<string, number>>;
  /** `undefined`: back to where the plugin wants it. */
  readonly onMoved: (screen: string, share: number | undefined) => void;
}

/** The described screens of plugins in this window (ADR-0050), for the tabs that show them. */
export interface ScreensView {
  readonly screenOf: (pageId: string) => ScreenOption | undefined;
  readonly open: OpenScreens;
  /** What tables are worked in with. */
  readonly input: InputMode;
  readonly splits: ScreenSplits;
}

const ScreensContext = createContext<ScreensView | null>(null);

export const ScreensProvider = ScreensContext.Provider;

/** The screen a page id names; `undefined` for a page that is a frame, and in a window without screens. */
export function useScreenOf(pageId: string | undefined): ScreenOption | undefined {
  const view = useContext(ScreensContext);
  return pageId === undefined ? undefined : view?.screenOf(pageId);
}

/** A mouse or a finger, which select rows in their own ways. */
export function useScreenInput(): InputMode {
  const view = useContext(ScreensContext);
  if (view === null) throw new Error("useScreenInput must be used inside ScreensProvider");
  return view.input;
}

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
