import type { PluginDto } from "@fdash-app/contracts";
import { FormError, SettingSection, type TextRange } from "@fdash-app/ui-kit";
import { useTranslation } from "react-i18next";
import { failureText } from "../../features/errors/error-text.ts";
import { PluginKeyItem } from "./plugin-key-item.tsx";
import { SettingItem } from "./setting-item.tsx";
import { usePluginValues } from "./use-plugin-values.ts";
import type { SettingsSaver } from "./use-settings-saver.ts";

export interface PluginSettingsProps {
  readonly plugin: PluginDto;
  readonly saver: SettingsSaver;
  /** Only these rows, found by a search, with the part of the name to mark, under the plugin's name. */
  readonly only?: ReadonlyMap<string, TextRange | undefined>;
}

/**
 * The keys and settings of a plugin (brief 8.8, M5-3), drawn from the manifest's settings schema by the same rows as
 * the app's own. A key is typed but never shown again: its row says only whether one is stored.
 */
export function PluginSettings({ plugin, saver, only }: PluginSettingsProps) {
  const { t } = useTranslation();
  const { rows, error, change, setKey } = usePluginValues(plugin.id, saver);
  if (error !== null && rows === undefined) return <FormError>{failureText(t, error)}</FormError>;
  if (rows === undefined) return null;
  const shown = ({ id }: { readonly id: string }) => only === undefined || only.has(id);
  const keys = rows.keys
    .filter(shown)
    .map((row) => (
      <PluginKeyItem
        key={row.id}
        row={row}
        found={only?.get(row.id)}
        problem={saver.problemOf(row.id)}
        onChange={(value, done) => setKey(row.id, row.field, value, done)}
      />
    ));
  const settings = rows.settings
    .filter(shown)
    .map((row) => (
      <SettingItem
        key={row.id}
        row={row}
        value={row.value}
        found={only?.get(row.id)}
        problem={saver.problemOf(row.id)}
        onChange={(value) => change(row, value)}
      />
    ));
  if (only !== undefined) {
    return (
      <SettingSection title={`${t("plugins.title")} › ${plugin.name}`}>
        {keys}
        {settings}
      </SettingSection>
    );
  }
  return (
    <>
      {keys.length === 0 ? null : <SettingSection title={t("plugins.keys")}>{keys}</SettingSection>}
      {settings.length === 0 ? null : (
        <SettingSection title={t("plugins.settings")}>{settings}</SettingSection>
      )}
    </>
  );
}
