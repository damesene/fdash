import { Button } from "@fdash-app/ui-kit";
import { installedOrigin } from "@fdash-app/web-core";
import { useTranslation } from "react-i18next";
import type { InstalledPluginProps } from "../web-module.ts";
import { DownloadNote } from "./download-note.tsx";
import type { PluginDownloads } from "./plugin-downloads.ts";
import { useDownloads, useRepositories } from "./use-repositories.ts";

/**
 * What the repository of an installed plugin says about it, in the plugin's entry: where it came from, that its
 * version was withdrawn and why, and the update to a newer one. Nothing for an uploaded or a built-in plugin.
 */
export function InstalledUpdate({
  plugin,
  onStaged,
  downloads,
}: InstalledPluginProps & { readonly downloads: PluginDownloads }) {
  const { t } = useTranslation();
  const state = useDownloads(downloads);
  const repositories = useRepositories().data;
  const origin = repositories === undefined ? null : installedOrigin(repositories, plugin);
  if (origin === null) return null;
  const { key, repository, update, withdrawn } = origin;
  return (
    <>
      <p className="m-0 text-meta text-muted-fg wrap-anywhere">
        {t("pluginRepositories.from", { repository: repository.name })}
      </p>
      {withdrawn === undefined ? null : (
        <p className="m-0 text-danger wrap-anywhere">
          {t("pluginRepositories.withdrawnInstalled", { version: plugin.version, reason: withdrawn })}
        </p>
      )}
      <DownloadNote state={state} entry={key} />
      {update === undefined ? null : (
        <div>
          <Button
            size="sm"
            variant="primary"
            disabled={state.running !== null}
            onClick={() =>
              void downloads.start(
                { key, repositoryId: repository.id, pluginId: plugin.id, version: update },
                onStaged,
              )
            }
          >
            {t("pluginRepositories.update", { version: update })}
          </Button>
        </div>
      )}
    </>
  );
}
