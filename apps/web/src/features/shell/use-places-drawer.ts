import { useCallback, useEffect, useState } from "react";

/** Whether the single layout's places drawer is open, and how to change it. */
export interface PlacesDrawerState {
  readonly open: boolean;
  readonly setOpen: (open: boolean) => void;
}

/**
 * The single layout's places drawer ("Bookmarks", owner decision 2026-12-22), kept by the shell so
 * the `places.show` command can open it. It closes when another tab is shown (keys, the strip, an
 * opened folder); the single layout also starts with it closed whenever it is shown. While open it
 * holds a back entry (ui-kit `Drawer`), so Back closes it before Back walks the folder history.
 */
export function usePlacesDrawer(shownTabId: string): PlacesDrawerState & { readonly showPlaces: () => void } {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (shownTabId !== "") setOpen(false);
  }, [shownTabId]);
  const showPlaces = useCallback(() => setOpen(true), []);
  return { open, setOpen, showPlaces };
}
