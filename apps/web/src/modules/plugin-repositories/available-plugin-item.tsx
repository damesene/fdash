import { Button, EntryRow } from "@fdash-app/ui-kit";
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
  const now =
    pending !== null
      ? ({ text: t(pending.key, pending.values ?? {}), tone: "waiting" } as const)
      : installed !== null
        ? ({ text: installed, tone: "muted" } as const)
        : undefined;
  const busy = state.running !== null;
  const about = [plugin.description, t("pluginRepositories.from", { repository: repository.name })];
  return (
    <EntryRow
      label={plugin.name}
      detail={plugin.offered}
      description={about.filter((part) => part !== undefined).join(" · ")}
      state={now}
      open={{
        label: t("pluginRepositories.versionsOf", { name: plugin.name }),
        onOpen: () => setOpen(!open),
        expanded: open,
      }}
      below={
        <>
          <DownloadNote state={state} entry={available.key} />
          {plugin.offered === undefined ? (
            <p className="m-0 pb-2 text-sm text-muted-fg">{t("pluginRepositories.noStable")}</p>
          ) : null}
          {open ? (
            <div className="pb-2">
              <VersionList available={available} formats={formats} busy={busy} onInstall={onInstall} />
            </div>
          ) : null}
        </>
      }
    >
      {action === null ? null : (
        <Button
          variant="primary"
          disabled={busy}
          aria-label={t(`pluginRepositories.${action.kind}`, { version: action.version })}
          onClick={() => onInstall(action.version)}
        >
          {t(`pluginRepositories.${action.kind}Short`)}
        </Button>
      )}
    </EntryRow>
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
