import { Drawer } from "@fdash-app/ui-kit";
import { type ReactNode, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { useTouchGestures } from "../../../features/gestures/use-touch-gestures.ts";
import type { PlacesDrawerFinger } from "./drawer-finger.ts";

export interface PlacesDrawerProps {
  readonly open: boolean;
  readonly onClose: () => void;
  /** The finger moving the drawer, from the pager or on the drawer itself. */
  readonly finger: PlacesDrawerFinger;
  readonly viewportWidth: () => number;
  /** The places view. */
  readonly content: ReactNode;
  /** Everything below the header, which the drawer slides over. */
  readonly children: ReactNode;
}

/**
 * The places drawer of the single layout (owner decision 2026-12-22): the places view ("Bookmarks")
 * slides in from the left over the path row, the pages, the jobs row, the status line and the
 * action bar; the header with the tabs stays in reach, and a tap on a tab closes it. A swipe to the
 * left on it pushes it out with the finger. Only this component follows the finger's moves.
 */
export function PlacesDrawer({ open, onClose, finger, viewportWidth, content, children }: PlacesDrawerProps) {
  const { t } = useTranslation();
  const hold = useSyncExternalStore(finger.hold.subscribe, finger.hold.get);
  const [panel, setPanel] = useState<HTMLElement | null>(null);
  useTouchGestures(panel, {
    viewportWidth,
    canSwipe: () => true,
    onSwipeMove: (dx) => finger.finger.move(dx),
    onSwipeEnd: (dx, velocity) => finger.finger.end(dx, velocity),
  });
  return (
    <Drawer
      label={t("single.placesDrawer")}
      open={open}
      drag={hold.drag}
      {...(hold.settleMs === undefined ? {} : { settleMs: hold.settleMs })}
      onClose={onClose}
      panelRef={(element) => {
        setPanel(element);
        finger.panelRef(element);
      }}
      content={content}
    >
      {children}
    </Drawer>
  );
}
