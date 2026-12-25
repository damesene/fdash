import { createElement, type ReactNode } from "react";
import type {
  InstalledPluginParts,
  InstalledPluginProps,
  ModuleHost,
  ModuleInstance,
  PluginsPageProps,
  PluginsTab,
  PluginsWatchProps,
} from "../web-module.ts";
import { AvailablePlugins } from "./available-plugins.tsx";
import { InstalledNote, InstalledUpdate, InstalledVersions } from "./installed-update.tsx";
import { PluginDownloads } from "./plugin-downloads.ts";
import { RepositoryProblems, RepositoryStatus } from "./repository-status.tsx";
import { AVAILABLE_TAB, RepositoryWatch } from "./repository-watch.tsx";

/**
 * Plugin repositories in the shell (ADR-0047): the tab "Available" of the plugins page, and on its list of installed
 * plugins the check for updates and what the repository of each plugin says about it. Nothing is asked of a
 * repository before the owner opens "Available" or checks for updates.
 */
export class PluginRepositoriesRuntime implements ModuleInstance {
  readonly #host: ModuleHost;
  readonly #downloads: PluginDownloads;

  constructor(host: ModuleHost) {
    this.#host = host;
    this.#downloads = new PluginDownloads(host);
  }

  /** The components follow the downloads themselves; the shell has nothing to draw again. */
  readonly subscribe = (): (() => void) => () => undefined;

  readonly pluginsTab = (page: PluginsPageProps): PluginsTab => ({
    id: AVAILABLE_TAB,
    label: this.#host.t("pluginRepositories.available"),
    content: createElement(AvailablePlugins, { ...page, downloads: this.#downloads }),
  });

  readonly pluginsSubtitle = (): ReactNode => createElement(RepositoryStatus);

  readonly pluginsHeading = (page: PluginsPageProps): ReactNode => createElement(RepositoryProblems, page);

  readonly pluginsWatch = (props: PluginsWatchProps): ReactNode =>
    createElement(RepositoryWatch, { ...props, downloads: this.#downloads });

  readonly installedPlugin = (props: InstalledPluginProps): InstalledPluginParts => {
    const all = { ...props, downloads: this.#downloads };
    return {
      action: createElement(InstalledUpdate, all),
      note: createElement(InstalledNote, all),
      details: createElement(InstalledVersions, all),
    };
  };
}
