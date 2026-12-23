import { drawerOpenAfterSwipe, drawerShown, planPageSettle } from "@fdash-app/web-core";
import { useRef } from "react";
import type { DrawerFinger } from "./pager.tsx";

/** Where a finger holds the places drawer: its offset from rest, and the slide after it let go. */
interface DrawerHold {
  readonly drag: number | null;
  readonly settleMs?: number;
}

/** The finger's hold on the drawer, as a store the drawer alone reads (no re-render of the pages). */
interface DrawerFingerStore {
  readonly get: () => DrawerHold;
  readonly subscribe: (listener: () => void) => () => void;
}

export interface PlacesDrawerFinger {
  /** What the pager and the drawer's panel report the finger's moves to. */
  readonly finger: DrawerFinger;
  readonly hold: DrawerFingerStore;
  /** The drawer's panel, whose width the thresholds are measured against. */
  readonly panelRef: (element: MeasuredPanel | null) => void;
}

/** What the finger needs of the drawer's panel element. */
interface MeasuredPanel {
  readonly offsetWidth: number;
}

const LET_GO: DrawerHold = { drag: null };

/**
 * A finger moving the single layout's places drawer (owner decision 2026-12-22), from the pager
 * (pulling it in) or on the drawer (pushing it out): the drawer follows the finger, and when it
 * lifts web-core decides whether it rests open (`drawerOpenAfterSwipe`, the pager's thresholds)
 * and how long it glides there (`planPageSettle`). Moves go to a small store the drawer subscribes
 * to, so only the drawer is drawn again on every move.
 */
export function usePlacesDrawerFinger(open: boolean, setOpen: (open: boolean) => void): PlacesDrawerFinger {
  const latest = useRef({ open, setOpen });
  latest.current = { open, setOpen };
  const made = useRef<PlacesDrawerFinger | null>(null);
  if (made.current !== null) return made.current;

  let hold: DrawerHold = LET_GO;
  const listeners = new Set<() => void>();
  const set = (next: DrawerHold) => {
    hold = next;
    for (const listener of listeners) listener();
  };
  let panel: MeasuredPanel | null = null;
  made.current = {
    finger: {
      move: (dx) => set({ drag: dx }),
      end: (dx, velocity) => {
        const width = panel?.offsetWidth ?? 0;
        const wasOpen = latest.current.open;
        if (width <= 0) {
          set(LET_GO);
          return;
        }
        const drag = { open: wasOpen, dx, width };
        const nowOpen = drawerOpenAfterSwipe({ ...drag, velocity });
        const plan = planPageSettle(drawerShown(drag), nowOpen ? width : 0, velocity);
        if (nowOpen !== wasOpen) latest.current.setOpen(nowOpen);
        set({ drag: null, settleMs: plan.duration });
      },
    },
    hold: {
      get: () => hold,
      subscribe: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    panelRef: (element) => {
      panel = element;
    },
  };
  return made.current;
}
