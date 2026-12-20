import { BackEntryProvider } from "@fdash/ui-kit";
import type { CoreClient, DeviceSettingsStore, Platform } from "@fdash/web-core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { i18n } from "i18next";
import { useState } from "react";
import { I18nextProvider } from "react-i18next";
import { shouldRetry } from "../features/core-call.ts";
import { CoreClientProvider } from "../features/core-client-context.tsx";
import { createNavigation } from "../features/shell/use-navigation.ts";
import { WorkspaceStore } from "../features/workspace/workspace-store.ts";
import { AppShell } from "../ui/app-shell.tsx";

export interface AppProps {
  readonly client: CoreClient;
  readonly platform: Platform;
  /** Where this device keeps its layout and input settings (brief 11.3). */
  readonly deviceSettings: DeviceSettingsStore;
  readonly i18n: i18n;
  readonly reloadSuggested: boolean;
  readonly onReload: () => void;
}

export function App({ client, platform, deviceSettings, i18n, reloadSuggested, onReload }: AppProps) {
  const [queryClient] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: shouldRetry } } }),
  );
  const [store] = useState(() => new WorkspaceStore());
  const [navigation] = useState(() => createNavigation(platform, store, client));
  return (
    <I18nextProvider i18n={i18n}>
      <CoreClientProvider client={client}>
        <QueryClientProvider client={queryClient}>
          <BackEntryProvider addBackEntry={navigation.pushBackEntry}>
            <AppShell
              store={store}
              navigation={navigation}
              platform={platform}
              deviceSettings={deviceSettings}
              reloadSuggested={reloadSuggested}
              onReload={onReload}
            />
          </BackEntryProvider>
        </QueryClientProvider>
      </CoreClientProvider>
    </I18nextProvider>
  );
}
