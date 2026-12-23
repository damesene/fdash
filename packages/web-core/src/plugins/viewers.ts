import { FRAME_CALL_CAPABILITIES, type PluginDto } from "@fdash-app/contracts";
import { lastExtension, MATCH_RANK, matchedExtension, mimeRank, mimeTypeOf } from "./file-match.ts";
import { type FileTypeTable, resolveFileType } from "./file-types.ts";

/** A viewer that opens a file (brief 8.7), as the viewer host needs it. */
export interface ViewerOption {
  /** The viewer's id (`text-viewer.text`). */
  readonly id: string;
  readonly title: string;
  readonly pluginId: string;
  readonly pluginVersion: string;
  /** Its page, relative to the plugin folder; loaded through `CoreClient.pluginAssetUrl`. */
  readonly page: string;
  /** Its plugin may read files (`permissions.fs: "read"`): the frame's file calls are allowed. */
  readonly readsFiles: boolean;
  /**
   * Its plugin uses `frame.renditions` (ADR-0034, viewer use): fdash asks for the shown file's
   * rendition while the page loads.
   */
  readonly renditions: boolean;
  /** Its plugin uses `frame.settings`: fdash reads the plugin's settings for the page while it loads. */
  readonly settings: boolean;
}

/** The viewers that open a file, the default first, and the extension "Always use" applies to. */
export interface ViewerMatches {
  readonly viewers: readonly ViewerOption[];
  /** The file's extension (`.txt`), or "" when it has none (then nothing can be remembered). */
  readonly extension: string;
  /** The user chose the first viewer for this extension ("Always use for .ext"). */
  readonly chosen: boolean;
}

export interface ViewerQuery {
  /** The file's display name. */
  readonly name: string;
  /** `coarse` leaves out pages that do not support touch layouts (`mobile: false`). */
  readonly input: "fine" | "coarse";
  readonly fileTypes: FileTypeTable;
  /** The user's choices: extension (`.log`) to viewer id (user setting `defaultViewers`). */
  readonly choices: Readonly<Record<string, string>>;
  /**
   * The file's type by its content, once the probe answered (ADR-0034); it replaces the type by
   * extension, and a viewer declaring file types without it no longer matches by extension (a
   * `.ts` that is a video leaves the text viewer). Absent: by extension.
   */
  readonly contentType?: string;
}

/**
 * Every viewer of the enabled plugins that opens a file (owner decision 2026-12-21): matched by
 * extension, MIME type (from the extension) and file type. The default comes first: the user's
 * choice for the extension when that viewer matches, else the most specific match (extension, then
 * MIME type, then file type), on a tie a third-party plugin before a built-in one, then by plugin
 * id and declaration order. F3 opens the first; "Open with…" lists them all.
 */
export function viewersFor(plugins: readonly PluginDto[], query: ViewerQuery): ViewerMatches {
  const { name } = query;
  const mimeType = mimeTypeOf(name);
  const typeId = query.contentType ?? resolveFileType(name, query.fileTypes)?.id;
  const { contentType } = query;
  const ranked = plugins
    .filter((plugin) => plugin.status === "enabled")
    .flatMap((plugin) =>
      (plugin.viewers ?? []).flatMap((viewer, order) => {
        if (query.input === "coarse" && !viewer.mobile) return [];
        const otherType =
          contentType !== undefined && viewer.fileTypes.length > 0 && !viewer.fileTypes.includes(contentType);
        const rank =
          !otherType && matchedExtension(name, viewer.extensions) !== undefined
            ? MATCH_RANK.extension
            : Math.max(
                mimeRank(mimeType, viewer.mimeTypes),
                typeId !== undefined && viewer.fileTypes.includes(typeId) ? MATCH_RANK.fileType : 0,
              );
        if (rank === 0) return [];
        const option: ViewerOption = {
          id: viewer.id,
          title: viewer.title,
          pluginId: plugin.id,
          pluginVersion: plugin.version,
          page: viewer.page,
          readsFiles: plugin.permissions.fs === "read",
          renditions: (plugin.capabilities ?? []).includes(FRAME_CALL_CAPABILITIES["rendition.url"]),
          settings: (plugin.capabilities ?? []).includes(FRAME_CALL_CAPABILITIES["settings.get"]),
        };
        return [{ option, rank, builtin: plugin.source === "builtin", order }];
      }),
    )
    .sort(
      (a, b) =>
        b.rank - a.rank ||
        Number(a.builtin) - Number(b.builtin) ||
        (a.option.pluginId < b.option.pluginId ? -1 : a.option.pluginId > b.option.pluginId ? 1 : 0) ||
        a.order - b.order,
    )
    .map((entry) => entry.option);
  const extension = lastExtension(name);
  const choice = extension === "" ? undefined : query.choices[extension];
  const chosen = ranked.find((viewer) => viewer.id === choice);
  return {
    viewers: chosen === undefined ? ranked : [chosen, ...ranked.filter((viewer) => viewer !== chosen)],
    extension,
    chosen: chosen !== undefined,
  };
}
