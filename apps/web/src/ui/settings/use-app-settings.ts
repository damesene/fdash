import {
  type AppSettingRow,
  appStanding,
  SETTINGS_SECTIONS,
  type SettingStanding,
  type SettingsEdit,
  type SettingValue,
  type StoredUserSettings,
  valuesIn,
} from "@fdash-app/web-core";
import { notifyManager } from "@tanstack/react-query";
import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { failureText } from "../../features/errors/error-text.ts";
import { useSaveSettings } from "../../features/settings/use-settings.ts";
import type { PostMessage } from "../../features/shell/use-status-messages.ts";
import { type SettingsScope, savingId } from "./scope.ts";
import { settingText } from "./setting-item.tsx";
import type { SaveProblem, SettingsSaver, SettingToSave } from "./use-settings-saver.ts";

/** The settings of the app itself, in the values the window shows (Everywhere, or the phone's). */
export interface AppSettings {
  readonly scope: SettingsScope;
  readonly standingOf: (row: AppSettingRow) => SettingStanding;
  readonly applies: (row: AppSettingRow) => boolean;
  readonly problemOf: (row: AppSettingRow) => SaveProblem | undefined;
  /** Saves the row's new value; `false` when there is nothing to save. */
  readonly change: (row: AppSettingRow, value: SettingValue) => boolean;
  /** Puts it back: to the default, or for the phone to the value of Everywhere. */
  readonly reset: (row: AppSettingRow) => void;
  /** Saves a part of the settings that has a page of its own; `onEnd` hears whether it is stored. */
  readonly save: (setting: SettingToSave, edit: SettingsEdit, onEnd?: (stored: boolean) => void) => void;
}

/**
 * The user's settings go to the core and show at once (`useSettings` has them on top while they are on their way). A
 * change that met another one made elsewhere is told as a message.
 */
export function useAppSettings(
  stored: StoredUserSettings,
  scope: SettingsScope,
  saver: SettingsSaver,
  notify: PostMessage,
  examples: Readonly<Record<string, string>>,
): AppSettings {
  const { t } = useTranslation();
  const store = useSaveSettings();
  const { run } = saver;
  const { target } = scope;
  const save = useCallback(
    (setting: SettingToSave, edit: SettingsEdit, onEnd?: (stored: boolean) => void) =>
      run(
        setting,
        () =>
          new Promise((resolve) => {
            // After the stored settings have been shown, which the query cache tells in the same way.
            const end = (stored: boolean) => notifyManager.schedule(() => onEnd?.(stored));
            store(edit, {
              target,
              onSuccess: ({ outcome }) => {
                if (outcome === "mergedAfterConflict") notify(t("settings.conflictRetried"));
                end(true);
                resolve(null);
              },
              onError: (error) => {
                end(false);
                resolve({
                  text: t("settings.failed", { message: failureText(t, error) }),
                  canRetry: true,
                });
              },
            });
          }),
      ),
    [run, store, target, t, notify],
  );
  const values = valuesIn(stored, target);
  const settingOf = (row: AppSettingRow, value?: SettingValue): SettingToSave => ({
    id: savingId(scope, row.id),
    place: {
      // The viewers chosen for good are the only rows that are no part of the sections.
      category:
        SETTINGS_SECTIONS.find(({ rows }) => rows.some(({ id }) => id === row.id))?.category ?? "fileTypes",
      ...{ target, name: settingText(t, row.label, examples), hasRow: true },
    },
    ...(value === undefined ? {} : { value }),
  });
  return {
    scope,
    standingOf: (row) => appStanding(row, stored, target),
    applies: (row) => row.applies(values),
    problemOf: (row) => saver.problemOf(savingId(scope, row.id)),
    save,
    change: (row, value) => {
      const edit = row.change(values, value);
      if (edit === null) return false;
      save(settingOf(row, value), edit);
      return true;
    },
    reset: (row) => save(settingOf(row), row.back(values)),
  };
}
