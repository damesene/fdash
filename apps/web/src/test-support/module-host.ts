import type { CoreClient } from "@fdash/web-core";
import { QueryClient } from "@tanstack/react-query";
import { userDataAccess } from "../features/user-data/user-data-sync.ts";
import type { WorkspaceStore } from "../features/workspace/workspace-store.ts";
import type { ModuleHost } from "../modules/web-module.ts";
import { iconOf } from "../ui/command-icon.ts";

/**
 * A module's host for tests: the store, `run`, `focusList` and `notify` doing nothing unless given,
 * `newId` answering `new-id`,
 * `t` returning the key, every command enabled, no jobs, no plugins, `download` doing nothing, and the core (`client`, also behind the
 * per-user data, with its own query cache, `queryClient`).
 */
export function testModuleHost(
  store: WorkspaceStore,
  parts: Partial<Omit<ModuleHost, "store" | "userData" | "client">> & {
    readonly client?: Partial<CoreClient>;
    readonly queryClient?: QueryClient;
  } = {},
): ModuleHost {
  const queryClient = parts.queryClient ?? new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return {
    store,
    run: parts.run ?? (() => undefined),
    focusList: parts.focusList ?? (() => undefined),
    t: parts.t ?? (((key: string) => key) as unknown as ModuleHost["t"]),
    commandState: parts.commandState ?? (() => ({ enabled: true, icon: iconOf(undefined) })),
    notify: parts.notify ?? (() => undefined),
    newId: parts.newId ?? (() => "new-id"),
    userData: userDataAccess((parts.client ?? {}) as CoreClient, queryClient),
    client: (parts.client ?? {}) as CoreClient,
    jobs: parts.jobs ?? (() => []),
    reloadJobs: parts.reloadJobs ?? (() => undefined),
    plugins: parts.plugins ?? (() => []),
    download: parts.download ?? (() => undefined),
  };
}
