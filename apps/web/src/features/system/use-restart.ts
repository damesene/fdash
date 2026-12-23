import type { RestartMode, RestartStateDto } from "@fdash-app/contracts";
import { type CoreClientError, restartPhase } from "@fdash-app/web-core";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useState } from "react";
import { callValue } from "../core-call.ts";
import { useCoreClient } from "../core-client-context.tsx";
import { restartQueryKey } from "./restart-keys.ts";

/** How often the restart overlay asks whether the core is back. */
const RESTART_POLL_MS = 1000;

/**
 * The core's restart state (brief 8.4, 11.11), kept current by `system.restart` events and
 * reloaded with the plugins (`plugins.changed`) and after a reconnect.
 */
export function useRestartState(poll = false) {
  const client = useCoreClient();
  return useQuery({
    queryKey: restartQueryKey,
    queryFn: () => callValue(client.getRestartState()),
    refetchInterval: poll ? RESTART_POLL_MS : false,
    retry: false,
  });
}

/** Requests and cancels a restart; the answer is the new state at once (the event follows). */
export function useRestartActions(onError: (error: CoreClientError) => void) {
  const client = useCoreClient();
  const queryClient = useQueryClient();
  const settle = useCallback(
    (result: Awaited<ReturnType<typeof client.getRestartState>>) => {
      if (result.ok) queryClient.setQueryData<RestartStateDto>(restartQueryKey, result.value);
      else onError(result.error);
    },
    [queryClient, onError],
  );
  return {
    request: (mode: RestartMode) => void client.requestRestart({ body: { mode } }).then(settle),
    cancel: () => void client.cancelRestart().then(settle),
  };
}

/**
 * The restart overlay's phase (brief 11.11): shown from the moment a restart begins; while it
 * shows, the state is asked for every second, and once the core answers with another start id the
 * page reloads by itself (`reload`), so new plugin pages and settings come with it.
 */
export function useRestartOverlay(reload: () => void): boolean {
  const [from, setFrom] = useState<string | undefined>(undefined);
  const query = useRestartState(from !== undefined);
  const phase = restartPhase(query.data, from);
  useEffect(() => {
    if (phase === "restarting" && from === undefined && query.data !== undefined) setFrom(query.data.startId);
    if (phase === "restarted") reload();
  }, [phase, from, query.data, reload]);
  return phase !== "none";
}
