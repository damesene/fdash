import { crumbsOf } from "../../navigation/crumbs.ts";
import type { EntryNameDto, TabLocation } from "../../workspace/tab-location.ts";
import type { KindTab, TabKind } from "../tab-kind.ts";
import { FOLDER_CODEC } from "./folder-codec.ts";
import { type FolderData, newFolderData, type TabDefaults, viewOptions } from "./folder-data.ts";

/** A tab that lists a folder, or the roots overview. */
export const FOLDER_KIND: TabKind<FolderData> = {
  id: "folder",
  inTabSets: true,
  codec: FOLDER_CODEC,
  namePath: ({ location }, { roots, rootsLabel }) => {
    // The crumbs after the roots overview's: the root, then each folder (the roots tab: its label).
    const labels = crumbsOf(location, roots, rootsLabel).map((crumb) => crumb.label);
    return labels.length > 1 ? labels.slice(1) : labels;
  },
  icon: ({ location }) => (location === null ? "roots" : "folder"),
  folder: ({ location }) => location,
  openPaths: ({ location }) => (location === null ? [] : [location]),
  copy: (folder) => newFolderData(folder.location, viewOptions(folder), folder.cursor),
};

/** The kind's part of a tab that shows `location`. */
export function folderTab(
  location: TabLocation,
  defaults: TabDefaults,
  cursor: EntryNameDto | null = null,
): KindTab {
  return withFolder(newFolderData(location, defaults, cursor));
}

export function withFolder(folder: FolderData): KindTab {
  return { kindId: FOLDER_KIND.id, kindData: folder };
}

/** What a folder tab knows; `undefined` for a tab of another kind, which has no rows, marks or cursor. */
export function folderData(tab: KindTab): FolderData | undefined {
  return tab.kindId === FOLDER_KIND.id ? (tab.kindData as FolderData) : undefined;
}

/** The folder a tab lists; `null` for the roots overview and for a tab that lists nothing. */
export function listedFolder(tab: KindTab): TabLocation {
  return folderData(tab)?.location ?? null;
}

/** A tab stored before tabs had kinds: it was a folder, in the form this kind's version 1 kept. */
export function storedBeforeKinds(tab: unknown) {
  return { kind: FOLDER_KIND.id, dataVersion: 1, data: tab };
}
