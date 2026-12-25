import type { RepositoryPluginVersionDto } from "@fdash-app/contracts";
import type { AvailablePlugin } from "./available-plugins.ts";

/** A version in the version list of a plugin. */
export interface VersionChoice {
  readonly version: RepositoryPluginVersionDto;
  /** It is the installed one, and came from this repository. */
  readonly current: boolean;
  /** It can be installed now: it fits, was not withdrawn and is not the installed one. */
  readonly installable: boolean;
}

export interface VersionChoices {
  /** The newest first. */
  readonly choices: readonly VersionChoice[];
  /** Pre-releases left out, to be shown on demand. */
  readonly hidden: number;
}

/**
 * The versions of a plugin to choose from (ADR-0047 point 3): stable ones, and pre-releases when asked for or
 * installed. Those that cannot be installed stay in the list, which says why.
 */
export function versionChoices(available: AvailablePlugin, showPrereleases: boolean): VersionChoices {
  const { installed, plugin, repository } = available;
  const current = installed?.repository === repository.id ? installed.version : undefined;
  const shown = plugin.versions.filter(
    (version) => showPrereleases || !version.prerelease || version.version === current,
  );
  return {
    choices: shown.map((version) => ({
      version,
      current: version.version === current,
      installable:
        version.version !== current && version.misfit === undefined && version.withdrawn === undefined,
    })),
    hidden: plugin.versions.length - shown.length,
  };
}
