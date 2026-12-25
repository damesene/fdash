import { Button } from "@fdash-app/ui-kit";
import { type AvailablePlugin, pendingChangeText } from "@fdash-app/web-core";
import type { TFunction } from "i18next";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { Formatters } from "../../features/panel/format.ts";
import { DownloadNote } from "./download-note.tsx";
import type { DownloadState } from "./plugin-downloads.ts";
import { VersionList } from "./version-list.tsx";

export interface AvailablePluginItemProps {
  readonly available: AvailablePlugin;
  readonly formats: Formatters;
  readonly state: DownloadState;
  readonly onInstall: (version: string) => void;
}

/**
 * One plugin a repository offers: a region named after it, with whether it is installed, the one thing to do with it
 * now, and its versions to choose from.
 */
export function AvailablePluginItem({ available, formats, state, onInstall }: AvailablePluginItemProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const { plugin, repository, action } = available;
  const installed = installedText(t, available);
  const pending = available.installed === undefined ? null : pendingChangeText(available.installed);
  const busy = state.running !== null;
  return (
    <li>
      <section aria-label={plugin.name} className="flex flex-col gap-1 border-b border-border py-2">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <h3 className="m-0 min-w-0 text-base font-semibold wrap-anywhere">{plugin.name}</h3>
          <span className="text-meta text-muted-fg wrap-anywhere">
            {plugin.offered === undefined
              ? t("pluginRepositories.noStable")
              : t("pluginRepositories.offered", { version: plugin.offered })}
            {` · ${t("pluginRepositories.from", { repository: repository.name })}`}
          </span>
        </div>
        {plugin.description === undefined ? null : <p className="m-0 wrap-anywhere">{plugin.description}</p>}
        {installed === null ? null : <p className="m-0 text-muted-fg">{installed}</p>}
        {pending === null ? null : (
          <p className="m-0 font-semibold">{t(pending.key, pending.values ?? {})}</p>
        )}
        <DownloadNote state={state} entry={available.key} />
        <div className="flex flex-wrap gap-2 pt-1">
          {action === null ? null : (
            <Button size="sm" variant="primary" disabled={busy} onClick={() => onInstall(action.version)}>
              {t(`pluginRepositories.${action.kind}`, { version: action.version })}
            </Button>
          )}
          <Button size="sm" aria-expanded={open} onClick={() => setOpen(!open)}>
            {t("pluginRepositories.versions")}
          </Button>
        </div>
        {open ? (
          <VersionList available={available} formats={formats} busy={busy} onInstall={onInstall} />
        ) : null}
      </section>
    </li>
  );
}

/** That the plugin is installed, and from where; `null` for one that is not or only waits for the restart. */
function installedText(t: TFunction, { installed, repository }: AvailablePlugin): string | null {
  if (installed === undefined || installed.pending?.kind === "install") return null;
  const here = installed.repository === repository.id;
  return t(here ? "pluginRepositories.installed" : "pluginRepositories.installedElsewhere", {
    version: installed.version,
  });
}
