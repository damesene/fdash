import type { DeviceSettingsStore, NavigationController, Platform, WindowHost } from "@fdash-app/web-core";
import type { DragEnvironment } from "../drag/drag-environment.ts";
import type { WorkspaceStore } from "../workspace/workspace-store.ts";

/** What the shell is started with (the app's environment). */
export interface ShellInputs {
  readonly store: WorkspaceStore;
  /** The address and Back and Forward (brief 11.12). */
  readonly navigation: NavigationController;
  readonly platform: Platform;
  readonly deviceSettings: DeviceSettingsStore;
  /** Hit tests, keys and files from the computer while dragging; absent in component tests. */
  readonly dragEnvironment?: DragEnvironment | undefined;
  /** Opens windows for tabs; absent in component tests. */
  readonly windows?: WindowHost | undefined;
}
