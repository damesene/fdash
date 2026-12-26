import { type DeviceKind, deviceKind, type Platform } from "@fdash-app/web-core";
import { createContext, type ReactNode, useContext, useSyncExternalStore } from "react";

const DeviceKindContext = createContext<DeviceKind>("computer");

export interface DeviceKindProviderProps {
  readonly platform: Pick<Platform, "deviceScreen" | "onDeviceScreenChange">;
  readonly children: ReactNode;
}

/** Tells the app below whether it runs on a phone (web-core `deviceKind`), also when that changes. */
export function DeviceKindProvider({ platform, children }: DeviceKindProviderProps) {
  const kind = useSyncExternalStore(platform.onDeviceScreenChange, () => deviceKind(platform.deviceScreen()));
  return <DeviceKindContext value={kind}>{children}</DeviceKindContext>;
}

/** The kind of this device: which of the user's settings hold here. */
export function useDeviceKind(): DeviceKind {
  return useContext(DeviceKindContext);
}
