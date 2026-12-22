import type { PluginDto, PluginFileTypeDto } from "@fdash/contracts";
import { MATCH_RANK, matchedExtension, mimeRank, mimeTypeOf } from "./file-match.ts";

/** A file type that applies to a file, with the plugin that declares it (OQ-7). */
export interface ResolvedFileType {
  readonly id: string;
  readonly title: string;
  /** Sanitised SVG markup, drawn as a CSS mask in the current text colour. */
  readonly iconSvg: string;
  readonly badge?: string;
  readonly pluginId: string;
}

/** Every file type of the enabled plugins, third-party ones first (they override built-in ones). */
export interface FileTypeTable {
  readonly types: readonly (PluginFileTypeDto & { readonly pluginId: string; readonly builtin: boolean })[];
}

export function fileTypeTable(plugins: readonly PluginDto[]): FileTypeTable {
  const enabled = plugins.filter((plugin) => plugin.status === "enabled");
  return {
    types: enabled.flatMap((plugin) =>
      (plugin.fileTypes ?? []).map((type) => ({
        ...type,
        pluginId: plugin.id,
        builtin: plugin.source === "builtin",
      })),
    ),
  };
}

/**
 * The type of a file (OQ-7): the user's choice for its extension (`userTypes`, extension to type
 * id) when that type exists, else the most specific match (extension, then MIME type) among the
 * enabled plugins, a third-party plugin before a built-in one (the built-in "File types" plugin
 * is the fallback), then by plugin id. `undefined`: the generic file icon.
 */
export function resolveFileType(
  name: string,
  table: FileTypeTable,
  userTypes: Readonly<Record<string, string>> = {},
): ResolvedFileType | undefined {
  const mimeType = mimeTypeOf(name);
  const chosenId = Object.entries(userTypes)
    .filter(([extension]) => matchedExtension(name, [extension]) !== undefined)
    .sort(([a], [b]) => b.length - a.length)[0]?.[1];
  const chosen = chosenId === undefined ? undefined : table.types.find((type) => type.id === chosenId);
  if (chosen !== undefined) return resolved(chosen);
  let best:
    | { readonly rank: number; readonly length: number; readonly type: FileTypeTable["types"][number] }
    | undefined;
  for (const type of table.types) {
    const extension = matchedExtension(name, type.extensions);
    const rank = extension !== undefined ? MATCH_RANK.extension : mimeRank(mimeType, type.mimeTypes);
    if (rank === 0) continue;
    const candidate = { rank, length: extension?.length ?? 0, type };
    if (best === undefined || better(candidate, best)) best = candidate;
  }
  return best === undefined ? undefined : resolved(best.type);
}

function better(
  a: { readonly rank: number; readonly length: number; readonly type: FileTypeTable["types"][number] },
  b: { readonly rank: number; readonly length: number; readonly type: FileTypeTable["types"][number] },
): boolean {
  if (a.rank !== b.rank) return a.rank > b.rank;
  if (a.length !== b.length) return a.length > b.length;
  if (a.type.builtin !== b.type.builtin) return !a.type.builtin;
  return a.type.pluginId < b.type.pluginId;
}

function resolved(type: FileTypeTable["types"][number]): ResolvedFileType {
  return {
    id: type.id,
    title: type.title,
    iconSvg: type.iconSvg,
    pluginId: type.pluginId,
    ...(type.badge === undefined ? {} : { badge: type.badge }),
  };
}
