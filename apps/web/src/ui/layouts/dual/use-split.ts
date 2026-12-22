import { PANEL_MIN_WIDTH_PX, type SplitterKey } from "@fdash-app/ui-kit";
import {
  clampSplit,
  type DeviceSettings,
  SPLIT_DEFAULT,
  splitAfterKey,
  splitBounds,
  splitFromOffset,
  splitLabel,
} from "@fdash-app/web-core";
import { useState } from "react";

/**
 * The ratio of the dual layout's two panels (owner decision 2026-12-20): stored per device, shown
 * clamped to the window's width, followed live while dragging and kept when the drag ends, a key
 * moves it, or a double click resets it. The maths is web-core's (`split.ts`).
 */
export function useSplit(
  settings: DeviceSettings,
  save: (settings: DeviceSettings) => void,
  width: () => number,
) {
  const [dragged, setDragged] = useState<number | null>(null);
  const available = width();
  const ratio = clampSplit(dragged ?? settings.split, available, PANEL_MIN_WIDTH_PX);
  const { min, max } = splitBounds(available, PANEL_MIN_WIDTH_PX);
  const keep = (split: number) => save({ ...settings, split });
  return {
    ratio,
    min,
    max,
    valueText: splitLabel(ratio),
    onDrag: (offset: number, total: number) => setDragged(splitFromOffset(offset, total, PANEL_MIN_WIDTH_PX)),
    onDragEnd: () => {
      if (dragged !== null) keep(dragged);
      setDragged(null);
    },
    onKey: (key: SplitterKey) => keep(splitAfterKey(ratio, key, available, PANEL_MIN_WIDTH_PX)),
    onReset: () => keep(SPLIT_DEFAULT),
  };
}
