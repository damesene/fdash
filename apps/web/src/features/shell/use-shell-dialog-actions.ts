import { type DeviceSettings, tabSetOf } from "@fdash/web-core";
import type { TFunction } from "i18next";
import { useState } from "react";
import { errorText, failureText } from "../errors/error-text.ts";
import type { SettingsDraft } from "../settings/settings-draft.ts";
import type { SettingsPatch, useSaveSettings } from "../settings/use-settings.ts";
import type { useUserDataActions } from "../user-data/use-user-data.ts";
import type { WorkspaceStore } from "../workspace/workspace-store.ts";
import type { PostMessage } from "./use-status-messages.ts";

/** The tab set name dialog's state: saving, or the error of the last attempt. */
export interface SavingTabSet {
  readonly busy: boolean;
  readonly error: string | null;
}

/**
 * The settings dialog, the keyboard shortcuts and action bar pages and the tab set name dialog: whether they are
 * open, and what saving them does (device settings stay on the device; user settings and tab sets go to the core).
 */
export function useShellDialogActions(options: {
  readonly t: TFunction;
  readonly store: WorkspaceStore;
  readonly save: ReturnType<typeof useSaveSettings>;
  readonly userData: ReturnType<typeof useUserDataActions>;
  readonly saveDeviceSettings: (settings: DeviceSettings) => void;
  readonly setNotice: PostMessage;
}) {
  const { t, store, save, userData, setNotice } = options;
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [actionBarOpen, setActionBarOpen] = useState(false);
  // The settings dialog's unsaved edits while a page opened from it is shown (M4-10).
  const [settingsDraft, setSettingsDraft] = useState<SettingsDraft | null>(null);
  const closeSettings = () => {
    setSettingsOpen(false);
    setSettingsDraft(null);
  };
  /** A page opened from the settings dialog closed: the dialog comes back with its edits. */
  const backToSettings = () => {
    if (settingsDraft !== null) setSettingsOpen(true);
  };
  const [savingTabSet, setSavingTabSet] = useState<SavingTabSet | null>(null);

  const saveTabSet = (name: string) => {
    setSavingTabSet({ busy: true, error: null });
    void userData.saveTabSet(name, tabSetOf(store.getState()).panels).then((error) => {
      if (error === null) {
        setSavingTabSet(null);
        setNotice(t("tabSets.saved", { name }));
      } else setSavingTabSet({ busy: false, error: errorText(t, error) });
    });
  };

  const saveSettings = (patch: SettingsPatch, device: DeviceSettings) => {
    options.saveDeviceSettings(device);
    if (Object.keys(patch).length === 0) {
      closeSettings();
      setNotice(t("settings.saved"));
      return;
    }
    save.mutate(patch, {
      onSuccess: ({ outcome }) => {
        closeSettings();
        setNotice(outcome === "saved" ? t("settings.saved") : t("settings.conflictRetried"));
      },
      onError: (error) => setNotice(t("settings.failed", { message: failureText(t, error) }), "error"),
    });
  };

  /** Stores a page's settings, then closes it with its notice (or says why it could not). */
  const savePage = (patch: SettingsPatch, close: () => void, saved: string) => {
    save.mutate(patch, {
      onSuccess: ({ outcome }) => {
        close();
        setNotice(outcome === "saved" ? saved : t("settings.conflictRetried"));
      },
      onError: (error) => setNotice(t("settings.failed", { message: failureText(t, error) }), "error"),
    });
  };

  /** Stores the keyboard shortcuts page's overrides; the keymap follows the saved settings. */
  const saveShortcuts = (keymap: Record<string, string[]>) =>
    savePage(
      { keymap },
      () => {
        setShortcutsOpen(false);
        backToSettings();
      },
      t("shortcuts.saved"),
    );

  /** Stores the action bar page's lists; the bar follows the saved settings. */
  const saveActionBar = (actionBar: { browsing: string[]; selection: string[] }) =>
    savePage(
      { actionBar },
      () => {
        setActionBarOpen(false);
        backToSettings();
      },
      t("actionBarSettings.saved"),
    );

  return {
    settingsOpen,
    shortcutsOpen,
    /** The unsaved edits of the settings dialog, to show again when it comes back. */
    settingsDraft,
    /** The settings dialog gives way to the keyboard shortcuts page and comes back after it. */
    openShortcuts: (draft: SettingsDraft) => {
      setSettingsDraft(draft);
      setSettingsOpen(false);
      setShortcutsOpen(true);
    },
    closeShortcuts: () => {
      setShortcutsOpen(false);
      backToSettings();
    },
    saveShortcuts,
    actionBarOpen,
    /** The settings dialog gives way to the action bar page and comes back after it. */
    openActionBar: (draft: SettingsDraft) => {
      setSettingsDraft(draft);
      setSettingsOpen(false);
      setActionBarOpen(true);
    },
    closeActionBar: () => {
      setActionBarOpen(false);
      backToSettings();
    },
    saveActionBar,
    openSettings: () => {
      setSettingsDraft(null);
      setSettingsOpen(true);
    },
    closeSettings,
    saveSettings,
    savingTabSet,
    askTabSetName: () => setSavingTabSet({ busy: false, error: null }),
    closeTabSet: () => setSavingTabSet(null),
    saveTabSet,
  };
}
