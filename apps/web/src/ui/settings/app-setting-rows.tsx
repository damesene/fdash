import type { RootDto } from "@fdash-app/contracts";
import { SettingSection, type TextRange } from "@fdash-app/ui-kit";
import {
  type AppSettingRow,
  pathLabel,
  SETTINGS_SECTIONS,
  type SettingsCategoryId,
} from "@fdash-app/web-core";
import { useTranslation } from "react-i18next";
import type { useFolderPicker } from "../../features/folder-picker/use-folder-picker.ts";
import { type FolderAccess, SettingItem, settingText } from "./setting-item.tsx";
import type { AppSettings } from "./use-app-settings.ts";

export interface AppSettingRowsProps {
  readonly category: SettingsCategoryId;
  readonly settings: AppSettings;
  readonly examples: Readonly<Record<string, string>>;
  readonly roots: readonly RootDto[];
  readonly pickFolder: ReturnType<typeof useFolderPicker>["pick"];
  /** Only these rows, found by a search, with the part of the name to mark, under the name of the category. */
  readonly only?: ReadonlyMap<string, TextRange | undefined>;
  readonly title?: string;
}

/** The app's own settings of one category, in their sections, or those of them a search found. */
export function AppSettingRows({ category, only, title, ...props }: AppSettingRowsProps) {
  const { t } = useTranslation();
  const item = (row: AppSettingRow) => (
    <AppSettingItem key={row.id} row={row} found={only?.get(row.id)} {...props} />
  );
  const sections = SETTINGS_SECTIONS.filter((section) => section.category === category);
  if (only !== undefined) {
    const rows = sections.flatMap((section) => section.rows).filter((row) => only.has(row.id));
    return rows.length === 0 ? null : <SettingSection title={title ?? ""}>{rows.map(item)}</SettingSection>;
  }
  return sections.map((section) => (
    <SettingSection key={section.titleKey} title={t(section.titleKey)}>
      {section.rows.map(item)}
    </SettingSection>
  ));
}

export interface AppSettingItemProps extends Omit<AppSettingRowsProps, "category" | "only" | "title"> {
  readonly row: AppSettingRow;
  readonly found?: TextRange | undefined;
}

/** One setting of the app in the values shown. */
export function AppSettingItem({ row, found, settings, examples, roots, pickFolder }: AppSettingItemProps) {
  const { t } = useTranslation();
  const folders: FolderAccess = {
    labelOf: (value) =>
      value !== null && typeof value === "object" && "rootId" in value
        ? pathLabel(value, roots, t("panel.roots"))
        : t("settings.homeFolderNone"),
    choose: (one, onChosen) =>
      void pickFolder({ title: settingText(t, one.label), canChoose: () => true }).then((folder) => {
        if (folder !== null) onChosen(folder);
      }),
  };
  return (
    <SettingItem
      {...{ row, found, examples, folders }}
      standing={settings.standingOf(row)}
      scope={settings.scope}
      applies={settings.applies(row)}
      problem={settings.problemOf(row)}
      onChange={(value) => settings.change(row, value)}
      onReset={() => settings.reset(row)}
    />
  );
}
