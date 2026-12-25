import type { PluginDto, PluginRepositoryDto, RepositoryPluginDto } from "@fdash-app/contracts";

/** What a repository's plugin offers the owner now. */
export type AvailableAction =
  /** Not installed: the newest stable version that fits. */
  | { readonly kind: "install"; readonly version: string }
  /** Installed from this repository, and a newer version fits. */
  | { readonly kind: "update"; readonly version: string }
  /** Installed from elsewhere: this repository's version can take its place. */
  | { readonly kind: "replace"; readonly version: string };

/** One plugin of one repository on the "Available" tab. */
export interface AvailablePlugin {
  /** Unique over all repositories, as two may offer the same id. */
  readonly key: string;
  readonly repository: PluginRepositoryDto;
  readonly plugin: RepositoryPluginDto;
  /** The installed plugin of the same id, wherever it came from. */
  readonly installed?: PluginDto;
  /** `null`: nothing to do in one step (up to date, a change waits for the restart, or no version fits). */
  readonly action: AvailableAction | null;
}

function pluginKey(repositoryId: string, pluginId: string): string {
  return `${repositoryId}/${pluginId}`;
}

/** The plugins of all repositories that match the search, by name. */
export function availablePlugins(
  repositories: readonly PluginRepositoryDto[],
  installed: readonly PluginDto[],
  search: string,
): readonly AvailablePlugin[] {
  const byId = new Map(installed.map((plugin) => [plugin.id, plugin]));
  const wanted = search.trim().toLowerCase();
  return repositories
    .flatMap((repository) =>
      repository.plugins
        .filter((plugin) => matches(plugin, wanted))
        .map((plugin) => available(repository, plugin, byId.get(plugin.id))),
    )
    .sort((a, b) => a.plugin.name.localeCompare(b.plugin.name) || (a.key < b.key ? -1 : 1));
}

function matches(plugin: RepositoryPluginDto, wanted: string): boolean {
  return [plugin.name, plugin.description ?? "", plugin.id].some((text) =>
    text.toLowerCase().includes(wanted),
  );
}

function available(
  repository: PluginRepositoryDto,
  plugin: RepositoryPluginDto,
  installed: PluginDto | undefined,
): AvailablePlugin {
  const key = pluginKey(repository.id, plugin.id);
  if (installed === undefined) {
    const { offered } = plugin;
    return {
      ...{ key, repository, plugin },
      action: offered === undefined ? null : { kind: "install", version: offered },
    };
  }
  return { key, repository, plugin, installed, action: actionOnInstalled(repository, plugin, installed) };
}

function actionOnInstalled(
  repository: PluginRepositoryDto,
  plugin: RepositoryPluginDto,
  installed: PluginDto,
): AvailableAction | null {
  if (installed.pending !== undefined) return null;
  if (installed.repository === repository.id) {
    return plugin.update === undefined ? null : { kind: "update", version: plugin.update };
  }
  return plugin.offered === undefined ? null : { kind: "replace", version: plugin.offered };
}

/** What the repository of an installed plugin says about it. */
export interface InstalledOrigin {
  readonly key: string;
  readonly repository: PluginRepositoryDto;
  /** The version it can be updated to; absent while a change waits for the restart. */
  readonly update?: string;
  /** Why the installed version was withdrawn. */
  readonly withdrawn?: string;
}

/** The repository an installed plugin came from, `null` for an uploaded or a built-in one. */
export function installedOrigin(
  repositories: readonly PluginRepositoryDto[],
  installed: PluginDto,
): InstalledOrigin | null {
  const repository = repositories.find((one) => one.id === installed.repository);
  if (repository === undefined) return null;
  const plugin = repository.plugins.find((one) => one.id === installed.id);
  const update = installed.pending === undefined ? plugin?.update : undefined;
  const withdrawn = plugin?.versions.find((one) => one.version === installed.version)?.withdrawn;
  return {
    ...{ key: pluginKey(repository.id, installed.id), repository },
    ...(update === undefined ? {} : { update }),
    ...(withdrawn === undefined ? {} : { withdrawn }),
  };
}

/** The installed plugins that can be updated. */
export function updatablePlugins(
  repositories: readonly PluginRepositoryDto[],
  installed: readonly PluginDto[],
): readonly PluginDto[] {
  return installed.filter((plugin) => installedOrigin(repositories, plugin)?.update !== undefined);
}
