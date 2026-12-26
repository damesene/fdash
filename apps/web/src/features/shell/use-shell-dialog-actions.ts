import type { Platform } from "@fdash-app/web-core";
import { useState } from "react";
import type { PostMessage } from "./use-status-messages.ts";

/** The shell's own windows (m6-change-amplification B2): at most one is open, so one value. */
type ShellDialog = "settings" | "about";

/** The settings and About: which one is open, and what they need of the platform. */
export function useShellDialogActions(
  notify: PostMessage,
  /** Choosing files (a plugin's package) and the desktop app's version (About). */
  platform: Pick<Platform, "pickFiles" | "desktopVersion">,
) {
  const [open, setOpen] = useState<ShellDialog | null>(null);
  /** The plugin whose page the settings start with. */
  const [settingsOf, setSettingsOf] = useState<string | undefined>();
  const openSettings = (pluginId?: string) => {
    setSettingsOf(pluginId);
    setOpen("settings");
  };
  return {
    /** The one shown, or `null`. */
    open,
    openSettings: () => openSettings(),
    openPluginSettings: openSettings,
    settingsOf,
    openAbout: () => setOpen("about"),
    close: () => setOpen(null),
    pickFiles: () => platform.pickFiles(),
    notify,
    /** The desktop app's version for About, `undefined` in a browser. */
    desktopVersion: platform.desktopVersion,
  };
}
