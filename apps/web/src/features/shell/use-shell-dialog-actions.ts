import type { DeviceSettings, Platform } from "@fdash-app/web-core";
import type { TFunction } from "i18next";
import { useState } from "react";
import { failureText } from "../errors/error-text.ts";
import type { SettingsDraft } from "../settings/settings-draft.ts";
import type { SaveSettings, SettingsPatch } from "../settings/use-settings.ts";
import type { PostMessage } from "./use-status-messages.ts";

/** A page the settings dialog gives way to; it comes back with its edits when the page closes. */
export type SettingsPage = "shortcuts" | "actionBar" | "plugins" | "fileTypes";

/** The pages the settings dialog opens, in its order, with the string key of their buttons. */
export const SETTINGS_PAGES: readonly { readonly id: SettingsPage; readonly textKey: string }[] = [
  { id: "shortcuts", textKey: "shortcuts.open" },
  { id: "actionBar", textKey: "actionBarSettings.open" },
  { id: "plugins", textKey: "plugins.open" },
  { id: "fileTypes", textKey: "fileTypes.open" },
];

/** The shell's own dialogs (m6-change-amplification B2): at most one is open, so one value. */
export type ShellDialog = "settings" | "about" | SettingsPage;

/**
 * The settings dialog, the pages it opens and About: which one is open, and what saving them does
 * (device settings stay on the device; user settings go to the core).
 */
export function useShellDialogActions(options: {
  readonly t: TFunction;
  readonly save: SaveSettings;
  readonly saveDeviceSettings: (settings: DeviceSettings) => void;
  readonly setNotice: PostMessage;
  /** Choosing files (the plugins page's package) and the desktop app's version (About). */
  readonly platform: Pick<Platform, "pickFiles" | "desktopVersion">;
}) {
  const { t, save, setNotice } = options;
  const [open, setOpen] = useState<ShellDialog | null>(null);
  // The settings dialog's unsaved edits while a page opened from it is shown (M4-10).
  const [settingsDraft, setSettingsDraft] = useState<SettingsDraft | null>(null);
  const closeSettings = () => {
    setOpen(null);
    setSettingsDraft(null);
  };
  /** A page opened from the settings dialog closed: the dialog comes back with its edits. */
  const closePage = () => setOpen(settingsDraft === null ? null : "settings");
  const saveSettings = (patch: SettingsPatch, device: DeviceSettings) => {
    options.saveDeviceSettings(device);
    if (Object.keys(patch).length === 0) {
      closeSettings();
      setNotice(t("settings.saved"));
      return;
    }
    save(patch, {
      onSuccess: ({ outcome }) => {
        closeSettings();
        setNotice(outcome === "saved" ? t("settings.saved") : t("settings.conflictRetried"));
      },
      onError: (error) => setNotice(t("settings.failed", { message: failureText(t, error) }), "error"),
    });
  };

  /** Stores a page's settings, then closes it with its notice (or says why it could not). */
  const savePage = (patch: SettingsPatch, saved: string) => {
    save(patch, {
      onSuccess: ({ outcome }) => {
        closePage();
        setNotice(outcome === "saved" ? saved : t("settings.conflictRetried"));
      },
      onError: (error) => setNotice(t("settings.failed", { message: failureText(t, error) }), "error"),
    });
  };

  return {
    /** The dialog shown, or `null`. */
    open,
    /** The unsaved edits of the settings dialog, to show again when it comes back. */
    settingsDraft,
    openSettings: () => {
      setSettingsDraft(null);
      setOpen("settings");
    },
    closeSettings,
    saveSettings,
    /** The settings dialog gives way to one of its pages and comes back after it. */
    openPage: (page: SettingsPage, draft: SettingsDraft) => {
      setSettingsDraft(draft);
      setOpen(page);
    },
    closePage,
    /** Stores the keyboard shortcuts page's overrides; the keymap follows the saved settings. */
    saveShortcuts: (keymap: Record<string, string[]>) => savePage({ keymap }, t("shortcuts.saved")),
    /** Stores the action bar page's lists; the bar follows the saved settings. */
    saveActionBar: (actionBar: { browsing: string[]; selection: string[] }) =>
      savePage({ actionBar }, t("actionBarSettings.saved")),
    pickFiles: () => options.platform.pickFiles(),
    notify: setNotice,
    /** The plugins page by itself, without the settings dialog behind it. */
    openPlugins: () => {
      setSettingsDraft(null);
      setOpen("plugins");
    },
    openAbout: () => setOpen("about"),
    closeAbout: () => setOpen(null),
    /** The desktop app's version for About, `undefined` in a browser. */
    desktopVersion: options.platform.desktopVersion,
  };
}
