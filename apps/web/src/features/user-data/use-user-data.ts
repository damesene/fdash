import type { TabSetDto, VfsPathDto } from "@fdash/contracts";
import type { CoreClientError } from "@fdash/web-core";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { callValue } from "../core-call.ts";
import { useCoreClient } from "../core-client-context.tsx";

export const tabSetsQueryKey = ["tabSets"] as const;

/** The user's saved tab sets, by name; kept current by `tabSets.changed` events. */
export function useTabSets(): readonly TabSetDto[] {
  const client = useCoreClient();
  const query = useQuery({
    queryKey: tabSetsQueryKey,
    queryFn: async (): Promise<readonly TabSetDto[]> => (await callValue(client.listTabSets())).tabSets,
    select: (sets) => [...sets].sort((a, b) => a.name.localeCompare(b.name)),
  });
  return query.data ?? [];
}

/**
 * Saves tab sets; resolves to the error or `null`. A new tab set
 * gets its id from `newId` (`Platform.newId`).
 */
export function useUserDataActions(newId: () => string) {
  const client = useCoreClient();
  const queryClient = useQueryClient();
  const saveTabSet = useCallback(
    async (
      name: string,
      panels: readonly [readonly VfsPathDto[], readonly VfsPathDto[]],
    ): Promise<CoreClientError | null> => {
      const result = await client.saveTabSet(newId(), {
        name,
        panels: [[...panels[0]], [...panels[1]]],
      });
      if (!result.ok) return result.error;
      void queryClient.invalidateQueries({ queryKey: tabSetsQueryKey });
      return null;
    },
    [client, queryClient, newId],
  );
  return { saveTabSet };
}
