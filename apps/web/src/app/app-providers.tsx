import type { CoreClient, Platform, SettingsCopyStore } from "@fdash-app/web-core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { i18n } from "i18next";
import { type ReactNode, useState } from "react";
import { I18nextProvider } from "react-i18next";
import { shouldRetry } from "../features/core-call.ts";
import { CoreClientProvider } from "../features/core-client-context.tsx";
import { DeviceKindProvider } from "../features/settings/device-kind-context.tsx";
import { startWithSettingsCopy, useSettingsCopy } from "../features/settings/use-settings-copy.ts";

export interface AppProvidersProps {
  readonly client: CoreClient;
  readonly platform: Platform;
  /** Where this device keeps a copy of the settings for its next start; without one it starts with the defaults. */
  readonly settingsCopy?: SettingsCopyStore | undefined;
  readonly i18n: i18n;
  readonly children: ReactNode;
}

/** What every window of fdash has around its UI: the strings, the core and a cache of its answers. */
export function AppProviders({ client, platform, settingsCopy, i18n, children }: AppProvidersProps) {
  const [queryClient] = useState(() => {
    const created = new QueryClient({
      // Coming back to the window reloads only what no live event keeps current (`useReloadOnReturn`).
      defaultOptions: { queries: { retry: shouldRetry, refetchOnWindowFocus: false } },
    });
    if (settingsCopy !== undefined) startWithSettingsCopy(created, settingsCopy);
    return created;
  });
  useSettingsCopy(queryClient, settingsCopy);
  return (
    <I18nextProvider i18n={i18n}>
      <CoreClientProvider client={client}>
        <QueryClientProvider client={queryClient}>
          <DeviceKindProvider platform={platform}>{children}</DeviceKindProvider>
        </QueryClientProvider>
      </CoreClientProvider>
    </I18nextProvider>
  );
}
