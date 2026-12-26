/**
 * The transitions of a folder tab's data (brief 11.2): navigation with its history, the breadcrumb
 * trail, cursor, selection and view options. Pure; the workspace reducer picks the tabs an action
 * acts on. An action that changes nothing returns the same object.
 */
import { isParentName } from "../../listing/parent-row-name.ts";
import { type EntryNameDto, sameLocation, sameName, type TabLocation } from "../../workspace/tab-location.ts";
import { trailAfter } from "../../workspace/trail.ts";
import type { FolderAction, SelectMode } from "./folder-actions.ts";
import type { FolderData, SortSpec, TabDefaults } from "./folder-data.ts";
import { leaveMounts } from "./leave-mounts.ts";

/** History entries kept per direction; older ones are dropped. */
export const HISTORY_LIMIT = 100;

/** `locked`: the tab keeps its folder, so navigation leaves it (closed mounts do not ask). */
export function reduceFolder(folder: FolderData, action: FolderAction, locked: boolean): FolderData {
  const next = reduce(folder, action, locked);
  // The breadcrumb trail follows every change of the folder here, in one place, unless the action
  // set the trail itself (`navigate` with `freshTrail`).
  if (next.trail !== folder.trail || sameLocation(next.location, folder.location)) return next;
  const trail = trailAfter(folder.trail, next.location);
  return trail === next.trail ? next : { ...next, trail };
}

function reduce(folder: FolderData, action: FolderAction, locked: boolean): FolderData {
  switch (action.type) {
    case "navigate":
      if (locked || sameLocation(folder.location, action.location)) return folder;
      return {
        ...folder,
        location: action.location,
        history: { back: pushLimited(folder.history.back, folder.location), forward: [] },
        selection: [],
        cursor: action.cursor ?? null,
        ...(action.freshTrail === true ? { trail: action.location } : {}),
      };
    case "back": {
      const previous = folder.history.back.at(-1);
      if (locked || previous === undefined) return folder;
      return {
        ...folder,
        location: previous,
        history: {
          back: folder.history.back.slice(0, -1),
          forward: pushLimited(folder.history.forward, folder.location),
        },
        selection: [],
        cursor: lastSegment(folder.location, previous),
      };
    }
    case "forward": {
      const next = folder.history.forward.at(-1);
      if (locked || next === undefined) return folder;
      return {
        ...folder,
        location: next,
        history: {
          back: pushLimited(folder.history.back, folder.location),
          forward: folder.history.forward.slice(0, -1),
        },
        selection: [],
        cursor: null,
      };
    }
    case "setCursor":
      if (action.shows === true)
        return { ...folder, cursor: action.name, cursorAsked: folder.cursorAsked + 1 };
      return sameCursor(folder.cursor, action.name) ? folder : { ...folder, cursor: action.name };
    case "select": {
      const selection = applySelection(folder.selection, action.names, action.mode);
      return sameNames(selection, folder.selection) ? folder : { ...folder, selection };
    }
    case "retainSelection": {
      const selection = folder.selection.filter((name) =>
        action.existing.some((other) => sameName(name, other)),
      );
      return selection.length === folder.selection.length ? folder : { ...folder, selection };
    }
    case "setSort":
      return sameSort(folder.sort, action.sort) ? folder : { ...folder, sort: action.sort };
    case "setViewMode":
      return folder.viewMode === action.viewMode ? folder : { ...folder, viewMode: action.viewMode };
    case "setShowHidden":
      return folder.showHidden === action.showHidden ? folder : { ...folder, showHidden: action.showHidden };
    case "applyTabDefaults":
      return followDefaults(folder, action.previous, action.next);
    case "leaveMounts":
      return leaveMounts(folder, action.roots);
  }
}

const sameSort = (a: SortSpec, b: SortSpec) => a.key === b.key && a.dir === b.dir;

function sameCursor(a: EntryNameDto | null, b: EntryNameDto | null): boolean {
  return a === null || b === null ? a === b : sameName(a, b);
}

/** Every view option still at its previous default takes the new one. */
function followDefaults(folder: FolderData, previous: TabDefaults, next: TabDefaults): FolderData {
  const sort = sameSort(folder.sort, previous.sort) ? next.sort : folder.sort;
  const viewMode = folder.viewMode === previous.viewMode ? next.viewMode : folder.viewMode;
  const showHidden = folder.showHidden === previous.showHidden ? next.showHidden : folder.showHidden;
  const same =
    sameSort(sort, folder.sort) && viewMode === folder.viewMode && showHidden === folder.showHidden;
  return same ? folder : { ...folder, sort, viewMode, showHidden };
}

/**
 * A selection after a `select` action. The parent row (`..`) is never marked, whichever way it was
 * reached (a key, a click, a paint, Select all): this is the one place that keeps it out.
 */
function applySelection(
  current: readonly EntryNameDto[],
  requested: readonly EntryNameDto[],
  mode: SelectMode,
): readonly EntryNameDto[] {
  const names = requested.filter((name) => !isParentName(name));
  const has = (list: readonly EntryNameDto[], name: EntryNameDto) =>
    list.some((other) => sameName(other, name));
  if (mode === "remove") return current.filter((name) => !has(names, name));
  const result: EntryNameDto[] = mode === "replace" ? [] : [...current];
  for (const name of names) {
    const index = result.findIndex((other) => sameName(other, name));
    if (index === -1) result.push(name);
    else if (mode === "toggle") result.splice(index, 1);
  }
  return result;
}

function sameNames(a: readonly EntryNameDto[], b: readonly EntryNameDto[]): boolean {
  return (
    a.length === b.length &&
    a.every((name, index) => {
      const other = b[index];
      return other !== undefined && sameName(name, other);
    })
  );
}

function pushLimited(list: readonly TabLocation[], location: TabLocation): readonly TabLocation[] {
  const next = [...list, location];
  return next.length > HISTORY_LIMIT ? next.slice(next.length - HISTORY_LIMIT) : next;
}

/** Going back to a parent places the cursor on the folder just left. */
function lastSegment(from: TabLocation, to: TabLocation): EntryNameDto | null {
  if (from === null || to === null || from.rootId !== to.rootId) return null;
  if (from.segments.length !== to.segments.length + 1) return null;
  const parent = { ...from, segments: from.segments.slice(0, -1) };
  return sameLocation(parent, to) ? (from.segments.at(-1) ?? null) : null;
}
