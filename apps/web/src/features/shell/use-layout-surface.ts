import type { LayoutSurface } from "@fdash-app/web-core";
import { useCallback, useEffect, useState } from "react";

/**
 * Which of a layout's own views the shell shows (`LayoutSurface`: the single layout's places
 * drawer, "Bookmarks", owner decision 2026-12-22), handed to every layout as `LayoutProps.surface`
 * (m6-change-amplification B5). The shell keeps it so a command (`places.show`) can show one. It
 * hides when another tab is shown (keys, the strip, an opened folder); a layout also starts with
 * it hidden. While the drawer is open it holds a back entry (ui-kit `Drawer`), so Back closes it
 * before Back walks the folder history.
 */
export interface LayoutSurfaceState {
  readonly shown: LayoutSurface | null;
  readonly show: (surface: LayoutSurface) => void;
  readonly hide: () => void;
}

export function useLayoutSurface(shownTabId: string): LayoutSurfaceState {
  const [shown, setShown] = useState<LayoutSurface | null>(null);
  useEffect(() => {
    if (shownTabId !== "") setShown(null);
  }, [shownTabId]);
  const show = useCallback((surface: LayoutSurface) => setShown(surface), []);
  const hide = useCallback(() => setShown(null), []);
  return { shown, show, hide };
}
