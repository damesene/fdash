/**
 * The workspace actions on the folder a tab shows (`folder-reducer.ts` applies them to its data). They
 * act on the active tab, on the tab they name, or on every tab (`applyTabDefaults`, `leaveMounts`); a
 * tab of another kind stays as it is.
 */
import type { VfsPathDto } from "@fdash-app/contracts";
import type { EntryNameDto, TabLocation } from "../../workspace/tab-location.ts";
import type { SortSpec, TabDefaults, ViewMode } from "./folder-data.ts";

/** How a selection changes: replace it, add or remove names, or toggle each name. */
export type SelectMode = "replace" | "add" | "remove" | "toggle";

export type FolderAction =
  /**
   * Shows `location` in the active tab; `cursor` places the cursor (for example on the folder left).
   * `freshTrail` starts a new breadcrumb trail at `location` even when it is on the old one (a
   * typed path or a loaded address); staying in the same folder keeps the trail.
   */
  | {
      readonly type: "navigate";
      readonly location: TabLocation;
      readonly cursor?: EntryNameDto | null;
      readonly freshTrail?: boolean;
    }
  | { readonly type: "back" }
  | { readonly type: "forward" }
  /**
   * Moves the cursor of the active tab, or of tab `tabId` (a row gone from a panel not active). `shows`: the user
   * asked for the cursor, so the list shows it even when it stays where it is.
   */
  | {
      readonly type: "setCursor";
      readonly name: EntryNameDto | null;
      readonly tabId?: string;
      readonly shows?: true;
    }
  /** Changes the selection of the active tab, or of tab `tabId` (a drag's source, wherever focus went). */
  | {
      readonly type: "select";
      readonly names: readonly EntryNameDto[];
      readonly mode: SelectMode;
      readonly tabId?: string;
    }
  /** Drops selected names that no longer exist (after a listing changed). */
  | { readonly type: "retainSelection"; readonly existing: readonly EntryNameDto[] }
  | { readonly type: "setSort"; readonly sort: SortSpec }
  | { readonly type: "setViewMode"; readonly viewMode: ViewMode }
  | { readonly type: "setShowHidden"; readonly showHidden: boolean }
  /**
   * The user's view defaults changed from `previous` to `next` (settings loaded at startup, or
   * saved): each tab view field still equal to its previous default takes the new one; a field the
   * user changed in that tab (Alt+H, a sort) stays as it is.
   */
  | { readonly type: "applyTabDefaults"; readonly previous: TabDefaults; readonly next: TabDefaults }
  /** Tabs inside these closed mounts move to the folder of the outermost archive (`mounts.closed`). */
  | { readonly type: "leaveMounts"; readonly roots: readonly VfsPathDto[] };
