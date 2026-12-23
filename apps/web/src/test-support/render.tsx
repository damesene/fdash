import type { CoreClient } from "@fdash-app/web-core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { type RenderHookResult, render, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { I18nextProvider } from "react-i18next";
import { CoreClientProvider } from "../features/core-client-context.tsx";
import { createI18n } from "../i18n/i18n.ts";

/** What the app provides around its UI: English strings, a core client and a query cache. */
function providers(client: Partial<CoreClient>) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const i18n = createI18n();
  const wrapper = ({ children }: { readonly children: ReactNode }) => (
    <I18nextProvider i18n={i18n}>
      <CoreClientProvider client={client as CoreClient}>
        <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
      </CoreClientProvider>
    </I18nextProvider>
  );
  return { queryClient, wrapper };
}

/** Renders UI inside the app's providers; `rerender` keeps them. */
export function renderWithApp(
  ui: ReactNode,
  client: Partial<CoreClient> = {},
): { readonly rerender: (next: ReactNode) => void; readonly queryClient: QueryClient } {
  const { queryClient, wrapper } = providers(client);
  const { rerender } = render(ui, { wrapper });
  return { rerender, queryClient };
}

/** Runs a hook inside the app's providers; `queryClient` is their query cache. */
export function renderHookWithApp<Result>(
  hook: () => Result,
  client: Partial<CoreClient> = {},
): RenderHookResult<Result, unknown> & { readonly queryClient: QueryClient } {
  const { queryClient, wrapper } = providers(client);
  return { ...renderHook(hook, { wrapper }), queryClient };
}
