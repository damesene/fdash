import type { UserSettingsDto } from "@fdash-app/contracts";
import type { AppSettingRow, DeviceSettings, SettingsValues, SettingValue } from "@fdash-app/web-core";
import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { failureText } from "../../features/errors/error-text.ts";
import { type SettingsPatch, useSaveSettings } from "../../features/settings/use-settings.ts";
import type { PostMessage } from "../../features/shell/use-status-messages.ts";
import type { SettingsSaver } from "./use-settings-saver.ts";

/** The settings of the app itself: their values, and changing them. */
export interface AppSettings {
  readonly values: SettingsValues;
  /** Saves the row's new value; `false` when there is nothing to save. */
  readonly change: (row: AppSettingRow, value: SettingValue) => boolean;
  /** Saves a part of the user's settings that has a page of its own; `id` is where a failure is told. */
  readonly save: (id: string, patch: SettingsPatch) => void;
}

/**
 * The user's settings go to the core and show at once (`useSettings` has them on top while they are on their way);
 * those of this device stay in the browser. A change that met another one made elsewhere is told as a message.
 */
export function useAppSettings(
  user: UserSettingsDto,
  device: DeviceSettings,
  saveDevice: (settings: DeviceSettings) => void,
  saver: SettingsSaver,
  notify: PostMessage,
): AppSettings {
  const { t } = useTranslation();
  const store = useSaveSettings();
  const { run } = saver;
  const save = useCallback(
    (id: string, patch: SettingsPatch) =>
      run(
        id,
        () =>
          new Promise((resolve) =>
            store(patch, {
              onSuccess: ({ outcome }) => {
                if (outcome === "mergedAfterConflict") notify(t("settings.conflictRetried"));
                resolve(null);
              },
              onError: (error) =>
                resolve({
                  text: t("settings.failed", { message: failureText(t, error) }),
                  canRetry: true,
                }),
            }),
          ),
      ),
    [run, store, t, notify],
  );
  const values: SettingsValues = { user, device };
  return {
    values,
    save,
    change: (row, value) => {
      const edit = row.change(values, value);
      if (edit === null) return false;
      if (edit.target === "user") save(row.id, edit.patch);
      else {
        saveDevice({ ...device, ...edit.patch });
        run(row.id, () => Promise.resolve(null));
      }
      return true;
    },
  };
}
