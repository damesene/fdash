/**
 * Download formats (ADR-0033): what the enabled plugins offer to pack folders and several items
 * into one file, each a plugin operation of the download role. The core picks them by that role,
 * never by plugin id; this decides their order, like viewers' (`viewersFor`).
 */
import type { PluginDto } from "@fdash-app/contracts";

/** A plugin's operation that packs items into one file. */
export interface DownloadFormat {
  readonly pluginId: string;
  readonly operationId: string;
  /** Names the format in "Download as…" ("Zip archive"). */
  readonly label: string;
  /** Ends the file's name (`.zip`). */
  readonly extension: string;
  /** The plugin's name, telling formats of the same label apart. */
  readonly pluginName: string;
}

/** A format chosen by the user ("Always use"). */
export interface DownloadFormatRef {
  readonly pluginId: string;
  readonly operationId: string;
}

/** Whether `format` is the one `ref` names. */
export function isFormat(format: DownloadFormatRef, ref: DownloadFormatRef | null): boolean {
  return ref !== null && format.pluginId === ref.pluginId && format.operationId === ref.operationId;
}

/**
 * The formats of the enabled plugins, the default first: the user's choice when that format is
 * offered, else a third-party plugin's before a built-in one, then by plugin id and declaration
 * order. Download uses the first; "Download as…" lists them all.
 */
export function downloadFormats(
  plugins: readonly PluginDto[],
  choice: DownloadFormatRef | null,
): readonly DownloadFormat[] {
  const ranked = plugins
    .filter((plugin) => plugin.status === "enabled")
    .flatMap((plugin) =>
      (plugin.downloads ?? []).map((download, order) => ({
        format: {
          pluginId: plugin.id,
          operationId: download.operationId,
          label: download.label,
          extension: download.extension,
          pluginName: plugin.name,
        },
        builtin: plugin.source === "builtin",
        order,
      })),
    )
    .sort(
      (a, b) =>
        Number(a.builtin) - Number(b.builtin) ||
        (a.format.pluginId < b.format.pluginId ? -1 : a.format.pluginId > b.format.pluginId ? 1 : 0) ||
        a.order - b.order,
    )
    .map((entry) => entry.format);
  const chosen = ranked.find((format) => isFormat(format, choice));
  return chosen === undefined ? ranked : [chosen, ...ranked.filter((format) => format !== chosen)];
}
