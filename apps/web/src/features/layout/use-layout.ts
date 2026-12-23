import {
  type DeviceSettings,
  type DeviceSettingsStore,
  decideInput,
  decideLayout,
  decodeDeviceSettings,
  encodeDeviceSettings,
  type InputMode,
  type Layout,
  type Platform,
} from "@fdash-app/web-core";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

export interface LayoutState {
  /** `undefined` until the shell was measured once (before the first paint). */
  readonly layout: Layout | undefined;
  readonly input: InputMode;
  /** Width of the shell in CSS pixels (0 before measuring). */
  readonly width: number;
  readonly deviceSettings: DeviceSettings;
  readonly saveDeviceSettings: (settings: DeviceSettings) => void;
  /** Attach to the element whose width is available to the workspace (the app shell). */
  readonly measure: (element: HTMLElement | null) => void;
}

/**
 * Layout and input policy in the page (brief 11.3): the shell's width, measured on every resize,
 * goes through `decideLayout` with the layout shown now, so the hysteresis holds; the device's
 * overrides come from the `DeviceSettingsStore`, and the input mode follows the primary pointer as it
 * changes (`Platform.onCoarsePointerChange`). Switching layouts changes only what is shown:
 * tabs and selection stay in the workspace model.
 */
export function useLayout(store: DeviceSettingsStore, platform: Platform): LayoutState {
  const [deviceSettings, setDeviceSettings] = useState(() => decodeDeviceSettings(store.load()));
  const [layout, setLayout] = useState<Layout | undefined>(undefined);
  const [width, setWidth] = useState(0);
  const [element, setElement] = useState<HTMLElement | null>(null);
  const [coarse, setCoarse] = useState(() => platform.coarsePointer());
  const override = useRef(deviceSettings.layout);
  override.current = deviceSettings.layout;
  const lastWidth = useRef(0);

  const decide = useCallback((available: number) => {
    lastWidth.current = available;
    setWidth(available);
    setLayout((current) => decideLayout({ availableWidth: available, override: override.current, current }));
  }, []);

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

  const saveDeviceSettings = useCallback(
    (next: DeviceSettings) => {
      store.save(encodeDeviceSettings(next));
      setDeviceSettings(next);
      override.current = next.layout;
      setLayout((current) =>
        decideLayout({ availableWidth: lastWidth.current, override: next.layout, current }),
      );
    },
    [store],
  );

  return {
    layout,
    input: decideInput({ override: deviceSettings.input, coarsePointer: coarse }),
    width,
    deviceSettings,
    saveDeviceSettings,
    measure: setElement,
  };
}
