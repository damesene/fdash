/** What a tab showing a folder knows: where it is, how it got there, its marks and view options. */
import type { EntryNameDto, TabLocation } from "../../workspace/tab-location.ts";

export type SortKey = "name" | "ext" | "size" | "mtime";
export interface SortSpec {
  readonly key: SortKey;
  readonly dir: "asc" | "desc";
}
export type ViewMode = "details" | "compact";

/** Options a new tab starts with (from the user's settings). */
export interface TabDefaults {
  readonly sort: SortSpec;
  readonly viewMode: ViewMode;
  readonly showHidden: boolean;
}

export interface FolderData {
  readonly location: TabLocation;
  readonly history: { readonly back: readonly TabLocation[]; readonly forward: readonly TabLocation[] };
  /** Names of selected entries, in selection order, without duplicates. */
  readonly selection: readonly EntryNameDto[];
  /** Name of the entry under the cursor; `null` before the listing is shown or when it is empty. */
  readonly cursor: EntryNameDto | null;
  /** How often a command asked for the cursor, also where it stays (Home on the first row): the list shows it then. */
  readonly cursorAsked: number;
  readonly sort: SortSpec;
  readonly viewMode: ViewMode;
  readonly showHidden: boolean;
  /**
   * The deepest folder of the breadcrumb trail: `location` or a folder below it that the tab was
   * in before it went up (`trail.ts`); the path row shows the crumbs down to it.
   */
  readonly trail: TabLocation;
}

/** The view options of a folder, as a new tab beside it takes them. */
export function viewOptions({ sort, viewMode, showHidden }: FolderData): TabDefaults {
  return { sort, viewMode, showHidden };
}

/** A folder just opened: no history, nothing marked. */
export function newFolderData(
  location: TabLocation,
  defaults: TabDefaults,
  cursor: EntryNameDto | null = null,
): FolderData {
  return {
    location,
    history: { back: [], forward: [] },
    selection: [],
    cursor,
    cursorAsked: 0,
    sort: defaults.sort,
    viewMode: defaults.viewMode,
    showHidden: defaults.showHidden,
    trail: location,
  };
}
