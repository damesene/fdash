/**
 * Download of folders and several items (owner decision 2026-12-21, ADR-0033): one file a plugin
 * packs, streamed by a job. Download uses the default format; "Download as…" chooses one when
 * there are two or more. Both apply to a folder, or to several items; one file is the core's
 * Download. Without a format (no enabled plugin packs) neither applies, so menus and the action
 * bar hide them.
 */
import type { VfsPathDto } from "@fdash-app/contracts";
import type { BrowseCommand, BrowseContext } from "../../commands/browse-context.ts";
import { rows } from "../../commands/browse-context.ts";
import { variant } from "../../commands/command-look.ts";
import { isEntryRow } from "../../listing/listing-view.ts";
import { targetRows } from "../../listing/target-rows.ts";
import { activeFolder } from "../../workspace/workspace-state.ts";
import type { DownloadFormat } from "./download-formats.ts";

/** What the commands need from the app's half of the module. */
export interface FolderDownloadControls {
  /** The formats offered now, the default first. */
  readonly formats: () => readonly DownloadFormat[];
  /** Starts the download of the items in a format. */
  readonly download: (sources: readonly VfsPathDto[], format: DownloadFormat) => void;
  /** Lets the user choose the format for the items. */
  readonly chooseFormat: (sources: readonly VfsPathDto[]) => void;
}

/**
 * The items a download packs: the marked entries, else the cursor's (the menu's scope), when they
 * are a folder or several items in a folder; none otherwise.
 */
export function downloadSources(context: BrowseContext): readonly VfsPathDto[] {
  const folder = activeFolder(context.workspace);
  if (folder === undefined || folder.location === null) return [];
  const targets = targetRows(folder, rows(context), context.menuScope).filter(isEntryRow);
  const packs = targets.length > 1 || targets.some((row) => row.kind === "directory");
  return packs ? targets.map((row) => row.path) : [];
}

/** The module's commands (`commands` of `FOLDER_DOWNLOAD_MODULE`). */
export function folderDownloadCommands(controls: FolderDownloadControls): readonly BrowseCommand[] {
  return [
    {
      id: "entry.downloadItems",
      // Lists of every command (action bar settings, shortcuts) tell it from the core's Download of a
      // file; where it applies (a folder or several items) it reads "Download".
      titleKey: "commands.entry.downloadItems",
      variants: [variant("targetCount > 0", { titleKey: "commands.entry.download" })],
      icon: "downloadItems",
      isEnabled: (context) => downloadSources(context).length > 0 && controls.formats().length > 0,
      run: (context) => {
        const sources = downloadSources(context);
        const [format] = controls.formats();
        if (sources.length > 0 && format !== undefined) controls.download(sources, format);
      },
    },
    {
      id: "entry.downloadAs",
      titleKey: "commands.entry.downloadAs",
      icon: "downloadAs",
      isEnabled: (context) => downloadSources(context).length > 0 && controls.formats().length > 1,
      run: (context) => {
        const sources = downloadSources(context);
        if (sources.length > 0) controls.chooseFormat(sources);
      },
    },
  ];
}
