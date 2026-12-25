import type { PluginRepositoryDto } from "@fdash-app/contracts";
import { Button, FormError } from "@fdash-app/ui-kit";
import { problemText, updatablePlugins } from "@fdash-app/web-core";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { failureText } from "../../features/errors/error-text.ts";
import type { PluginsPageProps } from "../web-module.ts";
import type { PluginDownloads } from "./plugin-downloads.ts";
import { useDownloads, useRepositories, useRepositoryCheck } from "./use-repositories.ts";

const NONE: readonly PluginRepositoryDto[] = [];

/**
 * Which plugins can be updated (the page lists them first), how old that knowledge is, and the button that asks the
 * repositories now. A repository that cannot be read is no failure of fdash: it is said calmly, and what was read before
 * stays. It is on both tabs, so it also hands a downloaded package to the page, at the latest when the page opens again.
 */
export function RepositoryStatus({
  plugins,
  formats,
  onFirst,
  onStaged,
  downloads,
}: PluginsPageProps & { readonly downloads: PluginDownloads }) {
  const { t } = useTranslation();
  const query = useRepositories();
  const check = useRepositoryCheck();
  const repositories = query.data ?? NONE;
  const updates = updatablePlugins(repositories, plugins);
  useEffect(() => {
    if (query.data === undefined || plugins.length === 0) return;
    const asOf = query.data.map(({ id, readAt }) => `${id} ${readAt ?? ""}`).join();
    onFirst(
      asOf,
      updatablePlugins(query.data, plugins).map((plugin) => plugin.id),
    );
  }, [query.data, plugins, onFirst]);
  const { staged } = useDownloads(downloads);
  useEffect(() => {
    const taken = staged === null ? null : downloads.takeStaged();
    if (taken !== null) onStaged(taken);
  }, [staged, downloads, onStaged]);
  const failure = check.error ?? query.error;
  return (
    <div className="grid gap-1 pb-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          disabled={check.isPending || repositories.length === 0}
          onClick={() => check.mutate({ ids: repositories.map((one) => one.id), when: "now" })}
        >
          {check.isPending ? t("pluginRepositories.checking") : t("pluginRepositories.check")}
        </Button>
        {updates.length === 0 ? null : (
          <span className="min-w-0 font-semibold wrap-anywhere">
            {t("pluginRepositories.updates", {
              count: updates.length,
              names: updates.map((plugin) => plugin.name).join(", "),
            })}
          </span>
        )}
      </div>
      <div role="status" className="text-meta text-muted-fg">
        {repositories.map((repository) => (
          <RepositoryLine key={repository.id} repository={repository} date={formats.date} />
        ))}
      </div>
      {failure === null ? null : <FormError>{failureText(t, failure)}</FormError>}
    </div>
  );
}

function RepositoryLine({
  repository,
  date,
}: {
  readonly repository: PluginRepositoryDto;
  readonly date: (ms: number) => string;
}) {
  const { t } = useTranslation();
  const { name, readAt, problem } = repository;
  if (problem !== undefined) {
    return (
      <p className="m-0 wrap-anywhere">
        {t(problemText(problem).key)}
        {readAt === undefined ? "" : ` ${t("pluginRepositories.olderShown", { date: date(readAt) })}`}
      </p>
    );
  }
  return (
    <p className="m-0 wrap-anywhere">
      {readAt === undefined
        ? t("pluginRepositories.notRead", { name })
        : t("pluginRepositories.readAt", { name, date: date(readAt) })}
    </p>
  );
}
