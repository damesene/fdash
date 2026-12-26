import {
  type DeviceSettingsStore,
  decodeDeviceState,
  encodeDeviceState,
  hasOldSettings,
  settingsTargetOf,
  settingsToTakeOver,
} from "@fdash-app/web-core";
import { useEffect, useRef } from "react";
import { useDeviceKind } from "./device-kind-context.tsx";
import { type SaveSettings, useSettings } from "./use-settings.ts";

/**
 * Takes the settings this browser kept itself over to the server, once (ADR-0053). They stay here until the core has
 * them, so a failure is tried again at the next start. Goes before 1.0, with web-core's `old-device-settings.ts`.
 */
export function useOldDeviceSettings(store: DeviceSettingsStore, save: SaveSettings): void {
  const query = useSettings();
  const target = settingsTargetOf(useDeviceKind());
  const answered = query.dataUpdatedAt > 0 ? query.data?.stored : undefined;
  const begun = useRef(false);
  useEffect(() => {
    if (answered === undefined || begun.current) return;
    begun.current = true;
    const old = store.load();
    if (!hasOldSettings(old)) return;
    const forget = () => store.save(encodeDeviceState(decodeDeviceState(store.load())));
    const patch = settingsToTakeOver(old, answered, target);
    if (Object.keys(patch).length === 0) forget();
    else save(patch, { target, onSuccess: forget });
  }, [store, save, answered, target]);
}
