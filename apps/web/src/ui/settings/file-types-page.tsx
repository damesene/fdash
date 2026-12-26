import { InfoCard, SettingSection } from "@fdash-app/ui-kit";
import {
  type ContentRuleSummary,
  type FileTypeOverview,
  fileTypesOverview,
  type InputMode,
  type StoredUserSettings,
  valuesIn,
  viewerRows,
} from "@fdash-app/web-core";
import type { TFunction } from "i18next";
import { type ReactNode, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { usePluginList } from "../../features/plugins/use-plugin-list.ts";
import { AppSettingItem, type AppSettingItemProps } from "./app-setting-rows.tsx";

export interface FileTypesPageProps {
  /** This device's input: on a touch screen viewers without touch layouts are left out. */
  readonly input: InputMode;
  /** The settings with the values shown, which decide the viewers. */
  readonly stored: StoredUserSettings;
  readonly rows: Omit<AppSettingItemProps, "row" | "found">;
  /** What modules add after the file types (the folder download module's download formats). */
  readonly sections: ReactNode;
}

/** The viewers of a type: each marked where it opens files by default ("Always use" included). */
function viewersText(t: TFunction, type: FileTypeOverview): string {
  if (type.viewers.length === 0) return t("fileTypes.none");
  return type.viewers
    .map((viewer) =>
      viewer.defaultFor.length === 0
        ? viewer.title
        : viewer.defaultFor.length === type.extensions.length
          ? t("fileTypes.viewerDefault", { viewer: viewer.title })
          : t("fileTypes.viewerDefaultFor", {
              viewer: viewer.title,
              extensions: viewer.defaultFor.join(", "),
            }),
    )
    .join("; ");
}

/** A type's content rules (ADR-0034): the text test or bytes at offsets, each with its priority. */
function contentText(t: TFunction, rules: readonly ContentRuleSummary[]): string {
  if (rules.length === 0) return t("fileTypes.none");
  return rules
    .map((rule) =>
      rule.kind === "text"
        ? t("fileTypes.contentText", { priority: rule.priority })
        : t("fileTypes.contentBytes", {
            priority: rule.priority,
            bytes: rule.bytes
              .map((part) =>
                t("fileTypes.contentAt", {
                  hex: (part.hex.toUpperCase().match(/../g) ?? []).join(" "),
                  offset: part.offset,
                }),
              )
              .join(", "),
          }),
    )
    .join("; ");
}

/**
 * The "File types" page of the settings (OQ-11, owner decision 2026-12-22), what the
 * enabled plugins declare about files. Each file type with its icon, extensions, MIME types and
 * plugin, its content rules (ADR-0034, explained once above the list) and the viewers that open
 * it with the default marked as opening a file would choose it (web-core `fileTypesOverview`);
 * then what modules add (download formats).
 */
export function FileTypesPage({ input, stored, rows, sections }: FileTypesPageProps) {
  const { t } = useTranslation();
  const plugins = usePluginList().data;
  const { target } = rows.settings.scope;
  const choices = valuesIn(stored, target).defaultViewers;
  const chosen = plugins === undefined ? [] : viewerRows({ plugins, input, stored, target });
  const types = useMemo(
    () => (plugins === undefined ? undefined : fileTypesOverview(plugins, { input, choices })),
    [plugins, input, choices],
  );
  const list = (values: readonly string[]) => (values.length === 0 ? t("fileTypes.none") : values.join(", "));
  return (
    <div className="grid gap-3 pt-4">
      {chosen.length === 0 ? null : (
        <div className="-mt-4">
          <SettingSection title={t("fileTypes.chosen")}>
            {chosen.map((row) => (
              <AppSettingItem key={row.id} row={row} {...rows} />
            ))}
          </SettingSection>
        </div>
      )}
      <p className="m-0 text-sm text-muted-fg">{t("fileTypes.help")}</p>
      <p className="m-0 text-sm text-muted-fg">{t("fileTypes.contentHelp")}</p>
      {types === undefined ? null : types.length === 0 ? (
        <p className="m-0">{t("fileTypes.empty")}</p>
      ) : (
        <ul aria-label={t("fileTypes.types")} className="m-0 list-none p-0">
          {types.map((type) => (
            <InfoCard
              key={`${type.pluginName}\u0000${type.id}`}
              title={type.title}
              iconSvg={type.iconSvg}
              items={[
                [t("fileTypes.extensions"), list(type.extensions)],
                [t("fileTypes.mimeTypes"), list(type.mimeTypes)],
                [t("fileTypes.content"), contentText(t, type.content)],
                [
                  t("fileTypes.plugin"),
                  type.builtin ? t("fileTypes.builtin", { name: type.pluginName }) : type.pluginName,
                ],
                [t("fileTypes.viewers"), viewersText(t, type)],
              ]}
            />
          ))}
        </ul>
      )}
      {sections}
    </div>
  );
}
