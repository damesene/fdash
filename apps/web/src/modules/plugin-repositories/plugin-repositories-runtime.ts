import { createElement, type ReactNode } from "react";
import type {
  InstalledPluginProps,
  ModuleHost,
  ModuleInstance,
  PluginsPageProps,
  PluginsTab,
} from "../web-module.ts";
import { AvailablePlugins } from "./available-plugins.tsx";
import { InstalledUpdate } from "./installed-update.tsx";
import { PluginDownloads } from "./plugin-downloads.ts";
import { RepositoryStatus } from "./repository-status.tsx";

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
    id: "available",
    label: this.#host.t("pluginRepositories.available"),
    content: createElement(AvailablePlugins, { ...page, downloads: this.#downloads }),
  });

  readonly pluginsHeading = (page: PluginsPageProps): ReactNode =>
    createElement(RepositoryStatus, { ...page, downloads: this.#downloads });

  readonly installedPlugin = (props: InstalledPluginProps): ReactNode =>
    createElement(InstalledUpdate, { ...props, downloads: this.#downloads });
}
