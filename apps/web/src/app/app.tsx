import { BackEntryProvider } from "@fdash-app/ui-kit";
import type { CoreClient, DeviceSettingsStore, Platform, WorkspaceLayoutStore } from "@fdash-app/web-core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { i18n } from "i18next";
import { useState } from "react";
import { I18nextProvider } from "react-i18next";
import { shouldRetry } from "../features/core-call.ts";
import { CoreClientProvider } from "../features/core-client-context.tsx";
import type { DragEnvironment } from "../features/drag/drag-environment.ts";
import { useMountsInUse } from "../features/mounts/use-mounts-in-use.ts";
import { ListPlacesProvider } from "../features/panel/list-places-context.tsx";
import { createNavigation } from "../features/shell/use-navigation.ts";
import { useWorkspacePersistence } from "../features/workspace/use-workspace-persistence.ts";
import { WorkspaceStore } from "../features/workspace/workspace-store.ts";
import { AppShell } from "../ui/app-shell.tsx";

export interface AppProps {
  readonly client: CoreClient;
  readonly platform: Platform;
  /** Where this device keeps its layout and input settings (brief 11.3). */
  readonly deviceSettings: DeviceSettingsStore;
  /** Where this device keeps the workspace across reloads (brief 10.5). */
  readonly workspaceLayout: WorkspaceLayoutStore;
  /** Dragging in the browser (hit tests, keys, files from the computer). */
  readonly dragEnvironment?: DragEnvironment;
  readonly i18n: i18n;
  readonly reloadSuggested: boolean;
  readonly onReload: () => void;
}

export function App(props: AppProps) {
  const { client, platform, deviceSettings, workspaceLayout, i18n, reloadSuggested, onReload } = props;
  const [queryClient] = useState(
    () =>
      new QueryClient({
        // Coming back to the window reloads only what no live event keeps current (`useReloadOnReturn`).
        defaultOptions: { queries: { retry: shouldRetry, refetchOnWindowFocus: false } },
      }),
  );
  // The stored workspace comes back before the navigation controller starts, so restoring it adds
  // no history entries; the loaded address's folder then opens in the active tab as before.
  const [store] = useState(() => WorkspaceStore.restored(workspaceLayout.load()));
  const [navigation] = useState(() => createNavigation(platform, store, client));
  useWorkspacePersistence(store, workspaceLayout);
  useMountsInUse(store, client);
  return (
    <I18nextProvider i18n={i18n}>
      <CoreClientProvider client={client}>
        <QueryClientProvider client={queryClient}>
          <BackEntryProvider addBackEntry={navigation.pushBackEntry}>
            <ListPlacesProvider>
              <AppShell
                store={store}
                navigation={navigation}
                platform={platform}
                deviceSettings={deviceSettings}
                {...(props.dragEnvironment === undefined ? {} : { dragEnvironment: props.dragEnvironment })}
                reloadSuggested={reloadSuggested}
                onReload={onReload}
              />
            </ListPlacesProvider>
          </BackEntryProvider>
        </QueryClientProvider>
      </CoreClientProvider>
    </I18nextProvider>
  );
}
