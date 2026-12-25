import type { PluginRepositoryDto } from "@fdash-app/contracts";
import { Field, Input } from "@fdash-app/ui-kit";
import { availablePlugins } from "@fdash-app/web-core";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { PluginsPageProps } from "../web-module.ts";
import { AvailablePluginItem } from "./available-plugin-item.tsx";
import type { PluginDownloads } from "./plugin-downloads.ts";
import { RepositoryStatus } from "./repository-status.tsx";
import { useDownloads, useRepositories, useRepositoryCheck } from "./use-repositories.ts";

const NONE: readonly PluginRepositoryDto[] = [];

/**
 * The tab "Available" (ADR-0047 point 9): the plugins of the repositories with a search. Opening it has the core read
 * the lists that are older than an hour. A plugin is removed on the tab "Installed", never here.
 */
export function AvailablePlugins(props: PluginsPageProps & { readonly downloads: PluginDownloads }) {
  const { t } = useTranslation();
  const { plugins, formats, onStaged, downloads } = props;
  const [search, setSearch] = useState("");
  const { data: repositories, isPending } = useRepositories();
  const { mutate: check, isPending: checking } = useRepositoryCheck();
  const asked = useRef(false);
  useEffect(() => {
    if (repositories === undefined || asked.current) return;
    asked.current = true;
    check({ ids: repositories.map((repository) => repository.id), when: "ifOld" });
  }, [repositories, check]);
  const state = useDownloads(downloads);
  const found = useMemo(
    () => availablePlugins(repositories ?? NONE, plugins, search),
    [repositories, plugins, search],
  );
  const empty = emptyText(repositories ?? NONE, isPending || checking);
  const skipped = (repositories ?? NONE).flatMap((repository) => repository.skipped);
  return (
    <div className="grid min-w-0 gap-2">
      <Field label={t("pluginRepositories.search")}>
        <Input
          type="search"
          value={search}
          autoComplete="off"
          onChange={(event) => setSearch(event.target.value)}
        />
      </Field>
      <RepositoryStatus {...props} />
      {found.length > 0 || empty === null ? null : <p className="m-0">{t(empty)}</p>}
      <ul className="m-0 list-none p-0">
        {found.map((available) => (
          <AvailablePluginItem
            key={available.key}
            available={available}
            formats={formats}
            state={state}
            onInstall={(version) =>
              void downloads.start(
                {
                  key: available.key,
                  repositoryId: available.repository.id,
                  pluginId: available.plugin.id,
                  version,
                },
                onStaged,
              )
            }
          />
        ))}
      </ul>
      {skipped.length === 0 ? null : (
        <p className="m-0 text-meta text-muted-fg wrap-anywhere">
          {t("pluginRepositories.skipped", { names: skipped.join(", ") })}
        </p>
      )}
    </div>
  );
}

/** Why the list is empty; `null` when nothing was read yet, for which the status above has the reason. */
function emptyText(repositories: readonly PluginRepositoryDto[], checking: boolean): string | null {
  if (checking) return "pluginRepositories.checking";
  if (repositories.some((repository) => repository.plugins.length > 0)) return "pluginRepositories.noMatch";
  const read = repositories.some((repository) => repository.readAt !== undefined);
  return read ? "pluginRepositories.none" : null;
}
