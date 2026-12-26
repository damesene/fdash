import type { PluginRepositoryDto } from "@fdash-app/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";
import { callValue } from "../../features/core-call.ts";
import { useCoreClient } from "../../features/core-client-context.tsx";
import { pluginsQueryKey } from "../../features/plugins/plugin-keys.ts";
import type { DownloadState, PluginDownloads } from "./plugin-downloads.ts";

/**
 * Below the key of the installed plugins, so the repositories are read again with them: what a repository offers
 * depends on what is installed.
 */
const repositoriesQueryKey = [...pluginsQueryKey, "repositories"] as const;

export const repositoryCheckKey = ["plugin-repositories", "check"] as const;

/** The repositories as the core read them last; asks no repository. */
export function useRepositories() {
  const client = useCoreClient();
  return useQuery({
    queryKey: repositoriesQueryKey,
    queryFn: async () => (await callValue(client.listPluginRepositories())).repositories,
  });
}

/** Has the core read the repositories again: at once (`now`), or only what is older than an hour (`ifOld`). */
export function useRepositoryCheck() {
  const client = useCoreClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: repositoryCheckKey,
    mutationFn: ({ ids, when }: { readonly ids: readonly string[]; readonly when: "now" | "ifOld" }) =>
      Promise.all(
        ids.map((id) => callValue(client.refreshPluginRepository({ params: { id }, body: { when } }))),
      ),
    onSuccess: (read) => {
      const byId = new Map(read.map((repository) => [repository.id, repository]));
      queryClient.setQueryData<readonly PluginRepositoryDto[]>(repositoriesQueryKey, (known) =>
        known?.map((repository) => byId.get(repository.id) ?? repository),
      );
    },
  });
}

export function useDownloads(downloads: PluginDownloads): DownloadState {
  return useSyncExternalStore(downloads.subscribe, downloads.state);
}
