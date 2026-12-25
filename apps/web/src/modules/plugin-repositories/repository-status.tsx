import type { PluginRepositoryDto } from "@fdash-app/contracts";
import { Button, FormError } from "@fdash-app/ui-kit";
import { problemText } from "@fdash-app/web-core";
import { useIsMutating } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { failureText } from "../../features/errors/error-text.ts";
import type { PluginsPageProps } from "../web-module.ts";
import { repositoryCheckKey, useRepositories, useRepositoryCheck } from "./use-repositories.ts";

const NONE: readonly PluginRepositoryDto[] = [];

/** Under the title of the plugins page: how old the knowledge about updates is, and the button that asks now. */
export function RepositoryStatus() {
  const { t, i18n } = useTranslation();
  const repositories = useRepositories().data ?? NONE;
  const check = useRepositoryCheck();
  const checking = useIsMutating({ mutationKey: repositoryCheckKey }) > 0;
  const read = repositories.flatMap(({ readAt }) => (readAt === undefined ? [] : [readAt]));
  // The time does not run while the page is open; it is taken again with every answer.
  const oldest = read.length === 0 ? undefined : Math.min(...read);
  const [now, setNow] = useState(() => Date.now());
  return (
    <span className="flex min-w-0 items-center gap-1">
      <span role="status" className="min-w-0 truncate">
        {checking
          ? t("pluginRepositories.checking")
          : oldest === undefined
            ? t("pluginRepositories.notRead")
            : t("pluginRepositories.readAgo", { ago: agoText(oldest, now, i18n.language) })}
      </span>
      <Button
        variant="ghost"
        size="sm"
        className="text-accent"
        disabled={checking || repositories.length === 0}
        onClick={() =>
          check.mutate(
            { ids: repositories.map((one) => one.id), when: "now" },
            { onSettled: () => setNow(Date.now()) },
          )
        }
      >
        {t("pluginRepositories.check")}
      </Button>
    </span>
  );
}

const UNITS = [
  ["day", 86_400_000],
  ["hour", 3_600_000],
  ["minute", 60_000],
] as const;

/** How long ago a time was, in whole days, hours or minutes ("2 hours ago", "now"). */
export function agoText(then: number, now: number, locale: string): string {
  const passed = Math.max(0, now - then);
  const format = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  for (const [unit, ms] of UNITS) if (passed >= ms) return format.format(-Math.floor(passed / ms), unit);
  return format.format(0, "second");
}

/**
 * Above the plugins: a repository that cannot be read. It is no failure of fdash: it is said calmly, and what was read
 * before stays.
 */
export function RepositoryProblems({ formats }: PluginsPageProps) {
  const { t } = useTranslation();
  const query = useRepositories();
  const problems = (query.data ?? NONE).flatMap(({ id, readAt, problem }) =>
    problem === undefined ? [] : [{ id, readAt, problem }],
  );
  return (
    <>
      {problems.map(({ id, readAt, problem }) => (
        <p key={id} role="status" className="m-0 text-sm wrap-anywhere text-muted-fg">
          {t(problemText(problem).key)}
          {readAt === undefined
            ? ""
            : ` ${t("pluginRepositories.olderShown", { date: formats.date(readAt) })}`}
        </p>
      ))}
      {query.error === null ? null : <FormError>{failureText(t, query.error)}</FormError>}
    </>
  );
}
