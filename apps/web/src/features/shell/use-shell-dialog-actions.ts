import type { DeviceSettings, Platform } from "@fdash-app/web-core";
import type { TFunction } from "i18next";
import { useState } from "react";
import { failureText } from "../errors/error-text.ts";
import type { SettingsDraft } from "../settings/settings-draft.ts";
import type { SettingsPatch, useSaveSettings } from "../settings/use-settings.ts";
import type { PostMessage } from "./use-status-messages.ts";

/**
 * The settings dialog and the keyboard shortcuts, action bar, plugins and file types pages, and About: whether they are
 * open, and what saving them does (device settings stay on the device; user settings go to the core).
 */
export function useShellDialogActions(options: {
  readonly t: TFunction;
  readonly save: ReturnType<typeof useSaveSettings>;
  readonly saveDeviceSettings: (settings: DeviceSettings) => void;
  readonly setNotice: PostMessage;
  /** Choosing files (the plugins page's package) and the desktop app's version (About). */
  readonly platform: Pick<Platform, "pickFiles" | "desktopVersion">;
}) {
  const { t, save, setNotice } = options;
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [actionBarOpen, setActionBarOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [pluginsOpen, setPluginsOpen] = useState(false);
  const [fileTypesOpen, setFileTypesOpen] = useState(false);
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
    pluginsOpen,
    /** The settings dialog gives way to the plugins page and comes back after it. */
    openPlugins: (draft: SettingsDraft) => {
      setSettingsDraft(draft);
      setSettingsOpen(false);
      setPluginsOpen(true);
    },
    closePlugins: () => {
      setPluginsOpen(false);
      backToSettings();
    },
    fileTypesOpen,
    /** The settings dialog gives way to the file types page and comes back after it. */
    openFileTypes: (draft: SettingsDraft) => {
      setSettingsDraft(draft);
      setSettingsOpen(false);
      setFileTypesOpen(true);
    },
    closeFileTypes: () => {
      setFileTypesOpen(false);
      backToSettings();
    },
    pickFiles: () => options.platform.pickFiles(),
    notify: setNotice,
    openSettings: () => {
      setSettingsDraft(null);
      setSettingsOpen(true);
    },
    closeSettings,
    saveSettings,
    aboutOpen,
    openAbout: () => setAboutOpen(true),
    closeAbout: () => setAboutOpen(false),
    /** The desktop app's version for About, `undefined` in a browser. */
    desktopVersion: options.platform.desktopVersion,
  };
}
