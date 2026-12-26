import {
  type DeviceStateStore,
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
 * them, so a failure is tried again at the next start; afterwards a mark of its own says that it is done, whatever a
 * tab with an older fdash writes here. Goes before 1.0, with web-core's `old-device-settings.ts`.
 */
export function useOldDeviceSettings(store: DeviceStateStore, save: SaveSettings): void {
  const query = useSettings();
  const target = settingsTargetOf(useDeviceKind());
  const isAnswered = query.dataUpdatedAt > 0 && query.data !== undefined;
  const begun = useRef(false);
  useEffect(() => {
    if (!isAnswered || begun.current) return;
    begun.current = true;
    const old = store.load();
    const done = () => {
      store.rememberSettingsTakenOver();
      const now = store.load();
      if (hasOldSettings(now)) store.save(encodeDeviceState(decodeDeviceState(now)));
    };
    if (store.areSettingsTakenOver() || !hasOldSettings(old)) return done();
    // Asked again when another browser was faster: what that one chose stays.
    save((latest) => settingsToTakeOver(old, latest, target), { target, onSuccess: done });
  }, [store, save, target, isAnswered]);
}
