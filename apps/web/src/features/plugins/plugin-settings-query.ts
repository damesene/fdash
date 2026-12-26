import type { ListPluginSettingsResponseDto, PluginSettingsResponseDto } from "@fdash-app/contracts";
import type { CoreClient } from "@fdash-app/web-core";
import { queryOptions } from "@tanstack/react-query";
import { callValue } from "../core-call.ts";
import { newestAnswer } from "../newest-answer.ts";

/** The settings of a plugin as the core answers them; `plugin.settings.changed` keeps them current. */
export const pluginSettingsKey = (pluginId: string) => ["plugins", pluginId, "settings"] as const;

export const pluginSettingsQuery = (client: CoreClient, pluginId: string) =>
  queryOptions({
    queryKey: pluginSettingsKey(pluginId),
    queryFn: async ({ client: queries }): Promise<PluginSettingsResponseDto> => {
      const newest = newestAnswer<PluginSettingsResponseDto>(queries, pluginSettingsKey(pluginId));
      return newest(await callValue(client.getPluginSettings({ params: { id: pluginId } })));
    },
  });

/** The settings of all plugins, for the search; a change of any of them makes it old. */
export const allPluginSettingsKey = ["plugins", "all settings"] as const;

export const allPluginSettingsQuery = (client: CoreClient) =>
  queryOptions({
    queryKey: allPluginSettingsKey,
    queryFn: async ({ client: queries }): Promise<ListPluginSettingsResponseDto["items"]> => {
      const { items } = await callValue(client.listPluginSettings());
      // A row that was found shows at once; what is known of a plugin already is kept current by itself.
      for (const { pluginId, settings } of items) {
        queries.setQueryData<PluginSettingsResponseDto>(
          pluginSettingsKey(pluginId),
          (known) => known ?? settings,
        );
      }
      return items;
    },
  });
