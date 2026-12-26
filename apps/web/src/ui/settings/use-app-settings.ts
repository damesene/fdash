import {
  type AppSettingRow,
  appStanding,
  editsInTurn,
  SETTINGS_SECTIONS,
  type SettingStanding,
  type SettingsEdit,
  type SettingValue,
  type StoredUserSettings,
  valuesIn,
} from "@fdash-app/web-core";
import { notifyManager } from "@tanstack/react-query";
import { useCallback, useRef } from "react";
import { useTranslation } from "react-i18next";
import { failureText } from "../../features/errors/error-text.ts";
import { useSaveSettings } from "../../features/settings/use-settings.ts";
import type { PostMessage } from "../../features/shell/use-status-messages.ts";
import { type SettingsScope, savingId } from "./scope.ts";
import { settingText } from "./setting-item.tsx";
import type { SaveProblem, SaveResult, SettingsSaver, SettingToSave } from "./use-settings-saver.ts";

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
  /** Saves a part of the settings that has a page of its own; `editOf` is the change of these of its parts. */
  readonly save: (setting: SettingToSave, editOf: (ids: readonly string[]) => SettingsEdit) => void;
  /** Saves an edit that depends on the one before it (web-core `editsInTurn`); `onEnd` hears when it has ended. */
  readonly saveInTurn: (setting: SettingToSave, edit: SettingsEdit, onEnd?: () => void) => void;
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
  const send = useCallback(
    (edit: SettingsEdit, onEnded?: (stored: boolean) => void) =>
      new Promise<SaveResult>((resolve) => {
        store(edit, {
          target,
          ...(onEnded === undefined ? {} : { onEnded }),
          onSuccess: ({ outcome }) => {
            if (outcome === "mergedAfterConflict") notify(t("settings.conflictRetried"));
            resolve(null);
          },
          onError: (error) =>
            resolve({
              text: t("settings.failed", { message: failureText(t, error) }),
              canRetry: true,
            }),
        });
      }),
    [store, target, t, notify],
  );
  const save = useCallback(
    (setting: SettingToSave, editOf: (ids: readonly string[]) => SettingsEdit) =>
      run(setting, (ids) => send(editOf(ids))),
    [run, send],
  );
  const turns = useRef(new Map<string, ReturnType<typeof editsInTurn>>());
  const saveInTurn = useCallback(
    (setting: SettingToSave, edit: SettingsEdit, onEnd?: () => void) => {
      const inTurn = turns.current.get(setting.id) ?? editsInTurn(target);
      turns.current.set(setting.id, inTurn);
      const turn = inTurn(edit);
      run(setting, async () => {
        turn.started();
        const result = await send(turn.edit, turn.ended);
        // After the stored settings have been shown, which the query cache tells in the same way.
        if (onEnd !== undefined) notifyManager.schedule(onEnd);
        return result;
      });
    },
    [run, send, target],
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
    saveInTurn,
    change: (row, value) => {
      const edit = row.change(values, value);
      if (edit === null) return false;
      save(settingOf(row, value), () => edit);
      return true;
    },
    reset: (row) => save(settingOf(row), () => row.back(values)),
  };
}
