import type { CoreClient } from "@fdash-app/web-core";
import { queryOptions } from "@tanstack/react-query";
import { callValue } from "../core-call.ts";

/** The settings of a plugin as the core answers them; `plugin.settings.changed` keeps them current. */
export const pluginSettingsKey = (pluginId: string) => ["plugins", pluginId, "settings"] as const;

export const pluginSettingsQuery = (client: CoreClient, pluginId: string) =>
  queryOptions({
    queryKey: pluginSettingsKey(pluginId),
    queryFn: () => callValue(client.getPluginSettings({ params: { id: pluginId } })),
  });
