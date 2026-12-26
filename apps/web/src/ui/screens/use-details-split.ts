import type { ScreenElementOf } from "@fdash-app/contracts";
import type { SplitterKey } from "@fdash-app/ui-kit";
import { detailsBorder, splitAfterKey, splitFromOffset, splitLabel } from "@fdash-app/web-core";
import { useState } from "react";
import { useScreenSplits } from "../../features/screens/screens-context.ts";
import { useDrawing } from "./drawing.ts";

/** The border between a screen and its details: where the author wants it until the user moves it, and then there on this device. */
export function useDetailsSplit(share: ScreenElementOf<"split">["share"]) {
  const { screenKey, width } = useDrawing();
  const splits = useScreenSplits();
  const [moved, setMoved] = useState(() => splits.get(screenKey));
  const { ratio, min, max, least } = detailsBorder(width, share, moved);
  const keep = (next: number | undefined) => {
    setMoved(next);
    splits.set(screenKey, next);
  };
  return {
    value: ratio,
    min,
    max,
    valueText: splitLabel(ratio),
    onDrag: (offset: number, total: number) =>
      setMoved(splitFromOffset(offset, total, (least / width) * total)),
    onDragEnd: () => keep(moved),
    onKey: (key: SplitterKey) => keep(key === "reset" ? undefined : splitAfterKey(ratio, key, width, least)),
    onReset: () => keep(undefined),
  };
}
