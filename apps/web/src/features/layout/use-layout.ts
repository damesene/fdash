import {
  type DeviceState,
  type DeviceStateStore,
  decideInput,
  decideLayout,
  decodeDeviceState,
  encodeDeviceState,
  type InputMode,
  type Layout,
  type Platform,
} from "@fdash-app/web-core";
import { useCallback, useEffect, useLayoutEffect, useState } from "react";
import { DEFAULT_SETTINGS, useSettings } from "../settings/use-settings.ts";

export interface LayoutState {
  /** `undefined` until the shell was measured once (before the first paint). */
  readonly layout: Layout | undefined;
  readonly input: InputMode;
  /** Width of the shell in CSS pixels (0 before measuring). */
  readonly width: number;
  /** What this device remembers of its windows. */
  readonly state: DeviceState;
  readonly saveState: (state: DeviceState) => void;
  /** Attach to the element whose width is available to the workspace (the app shell). */
  readonly measure: (element: HTMLElement | null) => void;
}

/**
 * Layout and input policy in the page (brief 11.3): the shell's width, measured on every resize,
 * goes through `decideLayout` with the layout shown now, so the hysteresis holds; the
 * overrides are settings of the user (ADR-0053), and the input mode follows the primary pointer as it
 * changes (`Platform.onCoarsePointerChange`). Switching layouts changes only what is shown:
 * tabs and selection stay in the workspace model.
 */
export function useLayout(store: DeviceStateStore, platform: Platform): LayoutState {
  const settings = useSettings().data?.settings ?? DEFAULT_SETTINGS;
  const [state, setState] = useState(() => decodeDeviceState(store.load()));
  const [layout, setLayout] = useState<Layout | undefined>(undefined);
  const [width, setWidth] = useState(0);
  const [element, setElement] = useState<HTMLElement | null>(null);
  const [coarse, setCoarse] = useState(() => platform.coarsePointer());
  const override = settings.layout;

  const decide = useCallback(
    (available: number) => {
      setWidth(available);
      setLayout((current) => decideLayout({ availableWidth: available, override, current }));
    },
    [override],
  );

  useLayoutEffect(() => {
    if (element === null) return undefined;
    decide(element.clientWidth);
    if (typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(() => decide(element.clientWidth));
    observer.observe(element);
    return () => observer.disconnect();
  }, [element, decide]);

  // The measured element is the UI root, which shows the theme: the desktop app recolours its
  // window buttons over the header to match (ADR-0028).
  useEffect(() => platform.followTheme(element), [platform, element]);

  // A hybrid device can switch its primary pointer (tablet mode, a docked mouse) (W-14).
  useEffect(() => {
    setCoarse(platform.coarsePointer());
    return platform.onCoarsePointerChange(setCoarse);
  }, [platform]);

  const saveState = useCallback(
    (next: DeviceState) => {
      store.save(encodeDeviceState(next, store.load()));
      setState(next);
    },
    [store],
  );

  return {
    layout,
    input: decideInput({ override: settings.input, coarsePointer: coarse }),
    width,
    state,
    saveState,
    measure: setElement,
  };
}
