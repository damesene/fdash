import { availablePlugins, installedOrigin, updatablePlugins } from "@fdash-app/web-core";
import { useEffect } from "react";
import type { PluginsWatchProps } from "../web-module.ts";
import type { PluginDownloads } from "./plugin-downloads.ts";
import { useDownloads, useRepositories } from "./use-repositories.ts";

/** The id of the tab the module adds. */
export const AVAILABLE_TAB = "available";

/**
 * Tells the settings what the core knows of the repositories (which plugins can be updated, how many there are, where
 * the installed ones came from) and hands over a downloaded package, at the latest when the settings open again. It asks
 * no repository.
 */
export function RepositoryWatch({
  plugins,
  onOffers,
  onStaged,
  downloads,
}: PluginsWatchProps & { readonly downloads: PluginDownloads }) {
  const repositories = useRepositories().data;
  useEffect(() => {
    if (repositories === undefined || plugins.length === 0) return;
    onOffers({
      asOf: repositories.map(({ id, readAt }) => `${id} ${readAt ?? ""}`).join(),
      updates: updatablePlugins(repositories, plugins).map((plugin) => plugin.id),
      tabCounts: repositories.every((repository) => repository.readAt === undefined)
        ? {}
        : { [AVAILABLE_TAB]: availablePlugins(repositories, plugins, "").length },
      sources: Object.fromEntries(
        plugins.flatMap((plugin) => {
          const origin = installedOrigin(repositories, plugin);
          return origin === null ? [] : [[plugin.id, origin.repository.name]];
        }),
      ),
    });
  }, [repositories, plugins, onOffers]);
  const { staged } = useDownloads(downloads);
  useEffect(() => {
    const taken = staged === null ? null : downloads.takeStaged();
    if (taken !== null) onStaged(taken);
  }, [staged, downloads, onStaged]);
  return null;
}
