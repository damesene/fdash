/**
 * A folder tab in the stored workspace (brief 10.5): folder, cursor, sort and view options. History
 * would make it large, a selection is short-lived, and the breadcrumb trail starts at the folder again.
 */
import { PathSegmentSchema, VfsPathSchema } from "@fdash-app/contracts";
import { isRecord } from "../../workspace/is-record.ts";
import type { TabDataCodec } from "../tab-kind.ts";
import {
  type FolderData,
  newFolderData,
  type SortKey,
  type SortSpec,
  type TabDefaults,
  type ViewMode,
  viewOptions,
} from "./folder-data.ts";

const SORT_KEYS: readonly SortKey[] = ["name", "ext", "size", "mtime"];
const VIEW_MODES: readonly ViewMode[] = ["details", "compact"];

export const FOLDER_CODEC: TabDataCodec<FolderData> = {
  version: 1,
  encode: (folder) => ({ location: folder.location, cursor: folder.cursor, ...viewOptions(folder) }),
  decode: (version, raw, { defaults }) => {
    if (version !== FOLDER_CODEC.version || !isRecord(raw)) return undefined;
    const location = raw.location === null ? null : VfsPathSchema.safeParse(raw.location);
    if (location !== null && !location.success) return undefined;
    const cursor = PathSegmentSchema.safeParse(raw.cursor);
    return newFolderData(
      location === null ? null : location.data,
      decodeTabDefaults(raw, defaults),
      cursor.success ? cursor.data : null,
    );
  },
};

/** View options read back; a field that cannot be read is the one of `fallback`. */
export function decodeTabDefaults(raw: unknown, fallback: TabDefaults): TabDefaults {
  if (!isRecord(raw)) return fallback;
  return {
    sort: decodeSort(raw.sort, fallback.sort),
    viewMode: VIEW_MODES.find((mode) => mode === raw.viewMode) ?? fallback.viewMode,
    showHidden: typeof raw.showHidden === "boolean" ? raw.showHidden : fallback.showHidden,
  };
}

function decodeSort(raw: unknown, fallback: SortSpec): SortSpec {
  if (!isRecord(raw)) return fallback;
  const key = SORT_KEYS.find((candidate) => candidate === raw.key);
  const dir = raw.dir === "asc" || raw.dir === "desc" ? raw.dir : undefined;
  return key === undefined || dir === undefined ? fallback : { key, dir };
}
