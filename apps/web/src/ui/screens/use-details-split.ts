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
  const [dragged, setDragged] = useState<number | undefined>();
  const { ratio, min, max, least } = detailsBorder(width, share, dragged ?? splits.shares[screenKey]);
  const keep = (next: number | undefined) => splits.onMoved(screenKey, next);
  return {
    value: ratio,
    min,
    max,
    valueText: splitLabel(ratio),
    onDrag: (offset: number, total: number) =>
      setDragged(splitFromOffset(offset, total, (least / width) * total)),
    onDragEnd: () => {
      if (dragged !== undefined) keep(dragged);
      setDragged(undefined);
    },
    onKey: (key: SplitterKey) => keep(key === "reset" ? undefined : splitAfterKey(ratio, key, width, least)),
    onReset: () => keep(undefined),
  };
}
