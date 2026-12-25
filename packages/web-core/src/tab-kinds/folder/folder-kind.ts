import { crumbsOf } from "../../navigation/crumbs.ts";
import type { TabKind } from "../tab-kind.ts";
import type { FolderData } from "./folder-data.ts";

/** A tab that lists a folder, or the roots overview. */
export const FOLDER_KIND: TabKind<FolderData> = {
  id: "folder",
  inTabSets: true,
  namePath: ({ location }, { roots, rootsLabel }) => {
    // The crumbs after the roots overview's: the root, then each folder (the roots tab: its label).
    const labels = crumbsOf(location, roots, rootsLabel).map((crumb) => crumb.label);
    return labels.length > 1 ? labels.slice(1) : labels;
  },
  icon: ({ location }) => (location === null ? "roots" : "folder"),
  folder: ({ location }) => location,
  openPaths: ({ location }) => (location === null ? [] : [location]),
};
