import { useQuery } from "@tanstack/react-query";
import { callValue } from "../core-call.ts";
import { useCoreClient } from "../core-client-context.tsx";
import { pluginsQueryKey } from "./plugin-keys.ts";

/** The installed plugins (`GET /plugins`), one query shared by every part that needs them. */
export function usePluginList() {
  const client = useCoreClient();
  return useQuery({
    queryKey: pluginsQueryKey,
    queryFn: async () => (await callValue(client.listPlugins())).plugins,
  });
}
