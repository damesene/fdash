import type { CoreClient } from "@fdash-app/web-core";
import { createContext, type ReactNode, useContext } from "react";

const CoreClientContext = createContext<CoreClient | null>(null);

/** Makes the `CoreClient` chosen by `main.tsx` available to the UI without importing an implementation. */
export function CoreClientProvider({
  client,
  children,
}: {
  readonly client: CoreClient;
  readonly children: ReactNode;
}) {
  return <CoreClientContext value={client}>{children}</CoreClientContext>;
}

export function useCoreClient(): CoreClient {
  const client = useContext(CoreClientContext);
  if (client === null) {
    throw new Error("useCoreClient must be used inside CoreClientProvider");
  }
  return client;
}
