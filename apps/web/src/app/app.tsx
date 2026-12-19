import type { CoreClient } from "@fdash/web-core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { CoreClientProvider } from "./core-client-context.tsx";
import { RootsView } from "./roots-view.tsx";

export function App({ client }: { readonly client: CoreClient }) {
  const [queryClient] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: 1 } } }));
  return (
    <CoreClientProvider client={client}>
      <QueryClientProvider client={queryClient}>
        <main className="fd-app">
          <h1>fdash</h1>
          <RootsView />
        </main>
      </QueryClientProvider>
    </CoreClientProvider>
  );
}
