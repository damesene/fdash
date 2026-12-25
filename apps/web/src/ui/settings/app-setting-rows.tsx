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
import type { SettingsSaver } from "./use-settings-saver.ts";

export interface AppSettingRowsProps {
  readonly category: SettingsCategoryId;
  readonly settings: AppSettings;
  readonly saver: SettingsSaver;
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
  const { settings, saver, examples } = props;
  const folders: FolderAccess = {
    labelOf: (value) =>
      value !== null && typeof value === "object" && "rootId" in value
        ? pathLabel(value, props.roots, t("panel.roots"))
        : t("settings.homeFolderNone"),
    choose: (row, onChosen) =>
      void props.pickFolder({ title: settingText(t, row.label), canChoose: () => true }).then((folder) => {
        if (folder !== null) onChosen(folder);
      }),
  };
  const item = (row: AppSettingRow) => (
    <SettingItem
      key={row.id}
      row={row}
      value={row.read(settings.values)}
      applies={row.applies(settings.values)}
      found={only?.get(row.id)}
      problem={saver.problemOf(row.id)}
      examples={examples}
      folders={folders}
      onChange={(value) => settings.change(row, value)}
    />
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
