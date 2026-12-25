import { Button, Checkbox, ExternalLink } from "@fdash-app/ui-kit";
import { type AvailablePlugin, misfitText, type VersionChoice, versionChoices } from "@fdash-app/web-core";
import type { TFunction } from "i18next";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { Formatters } from "../../features/panel/format.ts";

export interface VersionListProps {
  readonly available: AvailablePlugin;
  readonly formats: Formatters;
  /** A download runs: nothing else can be installed until it ends. */
  readonly busy: boolean;
  readonly onInstall: (version: string) => void;
}

/** The versions of a plugin (ADR-0047 point 3): those that cannot be installed say why. */
export function VersionList({ available, formats, busy, onInstall }: VersionListProps) {
  const { t } = useTranslation();
  const [prereleases, setPrereleases] = useState(false);
  const { choices, hidden } = versionChoices(available, prereleases);
  return (
    <div className="grid gap-1 pl-3">
      {hidden === 0 && !prereleases ? null : (
        <Checkbox
          label={t("pluginRepositories.showPrereleases")}
          checked={prereleases}
          onCheckedChange={setPrereleases}
        />
      )}
      <ul aria-label={t("pluginRepositories.versions")} className="m-0 grid list-none gap-2 p-0">
        {choices.map((choice) => {
          const { version, notes } = choice.version;
          return (
            <li key={version} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
              <span className="font-semibold">{version}</span>
              <span className="min-w-0 text-meta text-muted-fg wrap-anywhere">
                {facts(t, choice, formats).join(" · ")}
              </span>
              {notes === undefined ? null : (
                <ExternalLink
                  href={notes}
                  text={t("pluginRepositories.notes")}
                  label={t("pluginRepositories.notesOf", { version })}
                />
              )}
              {choice.installable ? (
                <Button size="sm" disabled={busy} onClick={() => onInstall(version)}>
                  {t("pluginRepositories.install", { version })}
                </Button>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function facts(t: TFunction, { version, current }: VersionChoice, formats: Formatters): readonly string[] {
  const published = version.published === undefined ? Number.NaN : Date.parse(version.published);
  const misfit = version.misfit === undefined ? null : misfitText(version.misfit);
  return [
    ...(current ? [t("pluginRepositories.current")] : []),
    ...(version.prerelease ? [t("pluginRepositories.prerelease")] : []),
    ...(Number.isNaN(published) ? [] : [formats.date(published)]),
    ...(version.size === undefined ? [] : [formats.size(version.size)]),
    ...(misfit === null ? [] : [t(misfit.key, misfit.values ?? {})]),
    ...(version.withdrawn === undefined
      ? []
      : [t("pluginRepositories.withdrawn", { reason: version.withdrawn })]),
  ];
}
