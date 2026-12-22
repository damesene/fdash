import { ACTION_BAR_RESERVED_PX, ACTION_BAR_SLOT_PX } from "@fdash-app/ui-kit";
import {
  type ActionBarMode,
  type ActionBarOrder,
  decodeActionBarOrder,
  estimateActionBarSlots,
  type StoredActionBarOrder,
} from "@fdash-app/web-core";
import { useCallback, useMemo, useState } from "react";

/**
 * The phone's action bar as the shell keeps it (owner decision 2026-12-20): the user's lists
 * (decoded from the user settings) and how many button slots the bar has in each mode on this
 * device. The bar measures its slots (`report`); until it has, they are estimated from the width.
 */
export interface ActionBarState {
  readonly order: ActionBarOrder;
  readonly slots: Readonly<Record<ActionBarMode, number>>;
  /** The bar measured `slots` button slots in `mode`. */
  readonly report: (mode: ActionBarMode, slots: number) => void;
}

export function useActionBar(stored: StoredActionBarOrder, width: number): ActionBarState {
  const order = useMemo(() => decodeActionBarOrder(stored), [stored]);
  const [measured, setMeasured] = useState<Partial<Record<ActionBarMode, number>>>({});
  const report = useCallback(
    (mode: ActionBarMode, slots: number) =>
      setMeasured((known) => (known[mode] === slots ? known : { ...known, [mode]: slots })),
    [],
  );
  const estimate = (mode: ActionBarMode) =>
    estimateActionBarSlots(width, ACTION_BAR_SLOT_PX, ACTION_BAR_RESERVED_PX[mode]);
  return {
    order,
    slots: {
      browsing: measured.browsing ?? estimate("browsing"),
      selection: measured.selection ?? estimate("selection"),
    },
    report,
  };
}
