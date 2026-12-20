import type { CoreClient, Platform } from "@fdash/web-core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { i18n } from "i18next";
import { useState } from "react";
import { I18nextProvider } from "react-i18next";
import { shouldRetry } from "../features/core-call.ts";
import { CoreClientProvider } from "../features/core-client-context.tsx";
import { WorkspaceStore } from "../features/workspace/workspace-store.ts";
import { AppShell } from "../ui/app-shell.tsx";

export interface AppProps {
  readonly client: CoreClient;
  readonly platform: Platform;
  readonly i18n: i18n;
  readonly reloadSuggested: boolean;
  readonly onReload: () => void;
}

export function App({ client, platform, i18n, reloadSuggested, onReload }: AppProps) {
  const [queryClient] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: shouldRetry } } }),
  );
  const [store] = useState(() => new WorkspaceStore());
  return (
    <I18nextProvider i18n={i18n}>
      <CoreClientProvider client={client}>
        <QueryClientProvider client={queryClient}>
          <AppShell store={store} platform={platform} reloadSuggested={reloadSuggested} onReload={onReload} />
        </QueryClientProvider>
      </CoreClientProvider>
    </I18nextProvider>
  );
}
