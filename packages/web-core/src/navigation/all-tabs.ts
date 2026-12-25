/**
 * The "All tabs" menu of a tab strip whose tabs do not all fit (owner decision 2026-12-22): every
 * tab of the strip in order, named as the strip names it, the active one marked, locked ones
 * marked; choosing one activates it.
 */
import { kindOf } from "../tab-kinds/registry.ts";
import type { TabIcon, TabNames } from "../tab-kinds/tab-kind.ts";
import type { TabState } from "../workspace/workspace-state.ts";
import { tabTitles } from "./tab-titles.ts";

export interface AllTabsEntry {
  /** The tab's id: choosing the entry activates it. */
  readonly id: string;
  /** The tab's accessible name (the whole path where names repeat in the strip). */
  readonly title: string;
  /** What the entry's icon shows: a locked tab, else what the tab's kind says. */
  readonly icon: TabIcon | "locked";
  readonly active: boolean;
  readonly locked: boolean;
}

export function allTabsEntries(
  tabs: readonly TabState[],
  activeTabId: string,
  names: TabNames,
): readonly AllTabsEntry[] {
  const titles = tabTitles(tabs, names);
  return tabs.map((tab, index) => ({
    id: tab.id,
    title: titles[index]?.title ?? "",
    icon: tab.locked ? "locked" : kindOf(tab).icon(tab),
    active: tab.id === activeTabId,
    locked: tab.locked,
  }));
}
