import type { CoreModule } from "../core-module.ts";
import { folderDownloadCommands } from "./folder-download-commands.ts";

/**
 * Folder download as a module (owner decision 2026-12-21, ADR-0031, ADR-0033): Download and
 * "Download as…" after the core's Download in the file menu and the selection list of the phone's
 * action bar, each listed only where it applies. No default keys.
 */
export const FOLDER_DOWNLOAD_MODULE: CoreModule = {
  id: "folder-download",
  menus: [
    { menu: "file", commandId: "entry.downloadItems", after: "entry.download", onlyWhenEnabled: true },
    { menu: "file", commandId: "entry.downloadAs", after: "entry.downloadItems", onlyWhenEnabled: true },
  ],
  actionBar: [
    { mode: "selection", commandId: "entry.downloadItems", after: "entry.download", onlyWhenEnabled: true },
    { mode: "selection", commandId: "entry.downloadAs", after: "entry.downloadItems", onlyWhenEnabled: true },
  ],
  commands: folderDownloadCommands,
};
