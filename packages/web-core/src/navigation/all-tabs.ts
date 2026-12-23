/**
 * The "All tabs" menu of a tab strip whose tabs do not all fit (owner decision 2026-12-22): every
 * tab of the strip in order, named as the strip names it, the active one marked, locked ones
 * marked; choosing one activates it.
 */
import type { RootDto } from "@fdash-app/contracts";
import { folderOf, type TabState } from "../workspace/workspace-state.ts";
import { tabTitles } from "./tab-titles.ts";

export interface AllTabsEntry {
  /** The tab's id: choosing the entry activates it. */
  readonly id: string;
  /** The tab's accessible name (the whole path where names repeat in the strip). */
  readonly title: string;
  /** What the entry's icon shows: the roots overview, a locked tab or a folder. */
  readonly icon: "roots" | "locked" | "folder";
  readonly active: boolean;
  readonly locked: boolean;
}

export function allTabsEntries(
  tabs: readonly Pick<TabState, "id" | "location" | "locked">[],
  activeTabId: string,
  roots: readonly RootDto[],
  rootsLabel: string,
): readonly AllTabsEntry[] {
  const titles = tabTitles(
    tabs.map((tab) => folderOf(tab)),
    roots,
    rootsLabel,
  );
  return tabs.map((tab, index) => ({
    id: tab.id,
    title: titles[index]?.title ?? "",
    icon: tab.locked ? "locked" : folderOf(tab) === null ? "roots" : "folder",
    active: tab.id === activeTabId,
    locked: tab.locked,
  }));
}
