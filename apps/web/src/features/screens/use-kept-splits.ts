import { type DeviceState, withScreenSplit } from "@fdash-app/web-core";
import { useMemo } from "react";
import type { ScreenSplits } from "./screens-context.ts";

/** The borders of screens as this device keeps them. */
export function useKeptSplits({
  state,
  saveState,
}: {
  readonly state: DeviceState;
  readonly saveState: (state: DeviceState) => void;
}): ScreenSplits {
  return useMemo(
    () => ({
      shares: state.screenSplits,
      onMoved: (screen, share) => saveState(withScreenSplit(state, screen, share)),
    }),
    [state, saveState],
  );
}
