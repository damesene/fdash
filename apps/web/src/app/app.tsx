import { BackEntryProvider } from "@fdash-app/ui-kit";
import type {
  CoreClient,
  DeviceSettingsStore,
  Platform,
  SettingsCopyStore,
  WindowHost,
  WorkspaceLayoutStore,
} from "@fdash-app/web-core";
import type { i18n } from "i18next";
import { useState } from "react";
import type { DragEnvironment } from "../features/drag/drag-environment.ts";
import { useMountsInUse } from "../features/mounts/use-mounts-in-use.ts";
import { ListPlacesProvider } from "../features/panel/list-places-context.tsx";
import { createNavigation } from "../features/shell/use-navigation.ts";
import { useWorkspacePersistence } from "../features/workspace/use-workspace-persistence.ts";
import { WorkspaceStore } from "../features/workspace/workspace-store.ts";
import { AppShell } from "../ui/app-shell.tsx";
import { AppProviders } from "./app-providers.tsx";

export interface AppProps {
  readonly client: CoreClient;
  readonly platform: Platform;
  /** Where this device keeps the state of its windows. */
  readonly deviceSettings: DeviceSettingsStore;
  /** Where this device keeps a copy of the user's settings. */
  readonly settingsCopy?: SettingsCopyStore;
  /** Where this device keeps the workspace across reloads (brief 10.5). */
  readonly workspaceLayout: WorkspaceLayoutStore;
  /** Dragging in the browser (hit tests, keys, files from the computer). */
  readonly dragEnvironment?: DragEnvironment;
  /** Opens windows for tabs. */
  readonly windows?: WindowHost;
  readonly i18n: i18n;
  readonly reloadSuggested: boolean;
  readonly onReload: () => void;
}

export function App(props: AppProps) {
  const { client, platform, deviceSettings, workspaceLayout, i18n, reloadSuggested, onReload } = props;
  // The stored workspace comes back before the navigation controller starts, so restoring it adds
  // no history entries; the loaded address's folder then opens in the active tab as before.
  const [store] = useState(() => WorkspaceStore.restored(workspaceLayout.load()));
  const [navigation] = useState(() => createNavigation(platform, store, client));
  useWorkspacePersistence(store, workspaceLayout);
  useMountsInUse(store, client);
  return (
    <AppProviders client={client} platform={platform} settingsCopy={props.settingsCopy} i18n={i18n}>
      <BackEntryProvider addBackEntry={navigation.pushBackEntry}>
        <ListPlacesProvider>
          <AppShell
            store={store}
            navigation={navigation}
            platform={platform}
            deviceSettings={deviceSettings}
            dragEnvironment={props.dragEnvironment}
            windows={props.windows}
            reloadSuggested={reloadSuggested}
            onReload={onReload}
          />
        </ListPlacesProvider>
      </BackEntryProvider>
    </AppProviders>
  );
}
