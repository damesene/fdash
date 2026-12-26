import { Button } from "@fdash-app/ui-kit";
import { availablePlugins, type InstalledOrigin, installedOrigin } from "@fdash-app/web-core";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { InstalledPluginProps } from "../web-module.ts";
import { DownloadNote } from "./download-note.tsx";
import type { PluginDownloads } from "./plugin-downloads.ts";
import { useDownloads, useRepositories } from "./use-repositories.ts";
import { VersionList } from "./version-list.tsx";

export type InstalledUpdateProps = InstalledPluginProps & { readonly downloads: PluginDownloads };

/** What the repository of the plugin says; `null` for an uploaded or a built-in one. */
function useOrigin({ plugin }: InstalledUpdateProps): InstalledOrigin | null {
  const repositories = useRepositories().data;
  return repositories === undefined ? null : installedOrigin(repositories, plugin);
}

/** The update of an installed plugin to a newer version of its repository. */
export function InstalledUpdate(props: InstalledUpdateProps) {
  const { t } = useTranslation();
  const { plugin, downloads } = props;
  const state = useDownloads(downloads);
  const origin = useOrigin(props);
  if (origin?.update === undefined) return null;
  const { key, repository, update } = origin;
  return (
    <Button
      variant="primary"
      disabled={state.running !== null}
      aria-label={t("pluginRepositories.update", { version: update })}
      onClick={() =>
        void downloads.start({ key, repositoryId: repository.id, pluginId: plugin.id, version: update })
      }
    >
      {t("pluginRepositories.updateShort")}
    </Button>
  );
}

/** That the installed version was withdrawn and why, and the download that runs or failed. */
export function InstalledNote(props: InstalledUpdateProps) {
  const { t } = useTranslation();
  const state = useDownloads(props.downloads);
  const origin = useOrigin(props);
  if (origin === null) return null;
  const { key, withdrawn } = origin;
  return (
    <>
      {withdrawn === undefined ? null : (
        <p className="m-0 pb-1 text-sm text-danger wrap-anywhere">
          {t("pluginRepositories.withdrawnInstalled", { version: props.plugin.version, reason: withdrawn })}
        </p>
      )}
      <DownloadNote state={state} entry={key} />
    </>
  );
}

/** The other versions of an installed plugin, on demand. */
export function InstalledVersions(props: InstalledUpdateProps) {
  const { t } = useTranslation();
  const { plugin, plugins, formats, downloads } = props;
  const [open, setOpen] = useState(false);
  const state = useDownloads(downloads);
  const repositories = useRepositories().data;
  const origin = useOrigin(props);
  const available = availablePlugins(repositories ?? [], plugins, "").find((one) => one.key === origin?.key);
  if (available === undefined) return null;
  return (
    <div className="grid justify-items-start gap-2">
      <Button aria-expanded={open} onClick={() => setOpen(!open)}>
        {t("pluginRepositories.otherVersions")}
      </Button>
      {open ? (
        <VersionList
          available={available}
          formats={formats}
          busy={state.running !== null}
          onInstall={(version) =>
            void downloads.start({
              key: available.key,
              repositoryId: available.repository.id,
              pluginId: plugin.id,
              version,
            })
          }
        />
      ) : null}
    </div>
  );
}
