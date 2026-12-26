import { FRAME_CALL_CAPABILITIES, type PluginDto, type PluginPageDto } from "@fdash-app/contracts";
import { type InputMode, needsTouchLayout } from "../layout/layout-policy.ts";
import { lastExtension, MATCH_RANK, matchedExtension, mimeRank, mimeTypeOf } from "./file-match.ts";
import { decideFileType, type FileTypeTable, resolveFileType } from "./file-types.ts";

/** A viewer, or a page of a plugin's own (`pageById`), as the frame layer needs it (brief 8.7). */
export interface ViewerOption {
  /** Its id (`text-viewer.text`). */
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
  /** Its plugin uses `frame.drop`: files dragged from a list can be dropped on its page in a tab. */
  readonly takesFiles: boolean;
  /** Its plugin uses `frame.tasks`: the page starts its tasks and hears of its jobs. */
  readonly tasks: boolean;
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
  readonly input: InputMode;
  readonly fileTypes: FileTypeTable;
  /** The user's choices: extension (`.log`) to viewer id (user setting `defaultViewers`). */
  readonly choices: Readonly<Record<string, string>>;
  /**
   * The file's type by its content, once the probe answered (ADR-0034); it replaces the type by
   * extension, and a viewer declaring file types without it no longer matches by extension (a
   * `.ts` that is a video leaves the text viewer), nor does any viewer without it when the content
   * contradicts the name (a PNG named `.log` leaves the log viewer; MIME types, taken from the
   * name, then do not count either). A viewer declaring no types opens the content's type when
   * one of its extensions belongs to that type alone. Absent: by extension.
   */
  readonly contentType?: string;
}

function viewerOption(plugin: PluginDto, viewer: PluginPageDto): ViewerOption {
  return {
    id: viewer.id,
    title: viewer.title,
    pluginId: plugin.id,
    pluginVersion: plugin.version,
    page: viewer.page,
    readsFiles: plugin.permissions.fs === "read",
    renditions: (plugin.capabilities ?? []).includes(FRAME_CALL_CAPABILITIES["rendition.url"]),
    settings: (plugin.capabilities ?? []).includes(FRAME_CALL_CAPABILITIES["settings.get"]),
    takesFiles: (plugin.capabilities ?? []).includes("frame.drop"),
    tasks: (plugin.capabilities ?? []).includes(FRAME_CALL_CAPABILITIES["task.start"]),
  };
}

/** Whether a plugin's page can be used with this input. */
export function fitsInput(viewer: Pick<PluginPageDto, "mobile">, input: InputMode): boolean {
  return viewer.mobile || !needsTouchLayout(input);
}

/**
 * The viewer with an id, for a tab that shows it; `undefined` when its plugin is not there or not
 * enabled, or its page does not support this input (a workspace restored on a phone).
 */
export function viewerById(
  plugins: readonly PluginDto[],
  id: string,
  input: InputMode,
): ViewerOption | undefined {
  return optionById(plugins, (plugin) => plugin.viewers, id, input);
}

/** A described screen of a plugin (ADR-0050), for the tab that shows it. fdash draws it, so it suits every input. */
export interface ScreenOption {
  readonly id: string;
  readonly title: string;
  readonly pluginId: string;
  readonly pluginName: string;
  readonly pluginVersion: string;
}

/** `undefined` when its plugin is not there or not enabled. */
export function screenById(plugins: readonly PluginDto[], id: string): ScreenOption | undefined {
  for (const { status, screens = [], id: pluginId, name: pluginName, version: pluginVersion } of plugins) {
    const screen = status === "enabled" ? screens.find((each) => each.id === id) : undefined;
    if (screen !== undefined) return { id, title: screen.title, pluginId, pluginName, pluginVersion };
  }
  return undefined;
}

/** The page of a plugin's own with an id, for the tab that shows it; as {@link viewerById}. */
export function pageById(
  plugins: readonly PluginDto[],
  id: string,
  input: InputMode,
): ViewerOption | undefined {
  return optionById(plugins, (plugin) => plugin.pages, id, input);
}

function optionById(
  plugins: readonly PluginDto[],
  pagesOf: (plugin: PluginDto) => readonly PluginPageDto[] | undefined,
  id: string,
  input: InputMode,
): ViewerOption | undefined {
  for (const plugin of plugins) {
    const page = plugin.status === "enabled" ? pagesOf(plugin)?.find((each) => each.id === id) : undefined;
    if (page !== undefined) return fitsInput(page, input) ? viewerOption(plugin, page) : undefined;
  }
  return undefined;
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
  const { contentType } = query;
  const decided = decideFileType(name, query.fileTypes, {
    probed: contentType === undefined ? undefined : { state: "known", id: contentType },
  });
  const typeId = decided.pending ? undefined : decided.fileType?.id;
  const byName = resolveFileType(name, query.fileTypes)?.id;
  /**
   * The types a viewer that declares none opens when the content decided the type: those its
   * extensions belong to alone (the image viewer's `.png` is only an image), so a picture with a
   * wrong extension still opens in it.
   */
  const impliedTypes = (extensions: readonly string[]): ReadonlySet<string> =>
    new Set(
      extensions.flatMap((extension) => {
        const ids = new Set(
          query.fileTypes.types.filter((type) => type.extensions.includes(extension)).map((type) => type.id),
        );
        return ids.size === 1 ? [...ids] : [];
      }),
    );
  const ranked = plugins
    .filter((plugin) => plugin.status === "enabled")
    .flatMap((plugin) =>
      (plugin.viewers ?? []).flatMap((viewer, order) => {
        if (!fitsInput(viewer, query.input)) return [];
        // Content of another type rules out an extension match: of a viewer that declares types
        // without it, and of any viewer when the content contradicts the name (a wrong extension).
        const otherType =
          contentType !== undefined &&
          !viewer.fileTypes.includes(contentType) &&
          (viewer.fileTypes.length > 0 || contentType !== byName);
        const opensType =
          typeId !== undefined &&
          (viewer.fileTypes.includes(typeId) ||
            (contentType !== undefined &&
              viewer.fileTypes.length === 0 &&
              impliedTypes(viewer.extensions).has(typeId)));
        const rank =
          !otherType && matchedExtension(name, viewer.extensions) !== undefined
            ? MATCH_RANK.extension
            : Math.max(
                otherType ? 0 : mimeRank(mimeType, viewer.mimeTypes),
                opensType ? MATCH_RANK.fileType : 0,
              );
        if (rank === 0) return [];
        return [{ option: viewerOption(plugin, viewer), rank, builtin: plugin.source === "builtin", order }];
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
