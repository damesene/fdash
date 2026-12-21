import type { CoreClient } from "@fdash/web-core";
import { QueryClient } from "@tanstack/react-query";
import { userDataAccess } from "../features/user-data/user-data-sync.ts";
import type { WorkspaceStore } from "../features/workspace/workspace-store.ts";
import type { ModuleHost } from "../modules/web-module.ts";

/**
 * A module's host for tests: the store, `run` and `focusList` doing nothing unless given, and the
 * per-user data reached through `client` (with its own query cache, `queryClient`).
 */
export function testModuleHost(
  store: WorkspaceStore,
  parts: Partial<Omit<ModuleHost, "store" | "userData">> & {
    readonly client?: Partial<CoreClient>;
    readonly queryClient?: QueryClient;
  } = {},
): ModuleHost {
  const queryClient = parts.queryClient ?? new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return {
    store,
    run: parts.run ?? (() => undefined),
    focusList: parts.focusList ?? (() => undefined),
    userData: userDataAccess((parts.client ?? {}) as CoreClient, queryClient),
  };
}
