import type { RootDto } from "@fdash-app/contracts";
import type { MenuItem, TabStripTab } from "@fdash-app/ui-kit";
import { type AllTabsEntry, allTabsEntries, folderOf, type TabState, tabTitles } from "@fdash-app/web-core";
import type { TFunction } from "i18next";
import { tabIcon } from "./panel-parts.tsx";

/**
 * The tabs of one strip as `TabStrip` draws them: each folder's name, or the start and end of its
 * path where the strip has tabs of the same name (web-core `tabTitles`), the roots overview's icon,
 * a close button where the tab may be closed (`canClose`, web-core `canCloseTab`).
 */
export function stripTabs(
  tabs: readonly Pick<TabState, "id" | "location" | "locked">[],
  roots: readonly RootDto[],
  rootsLabel: string,
  canClose: (tabId: string) => boolean,
): TabStripTab[] {
  const titles = tabTitles(
    tabs.map((tab) => folderOf(tab)),
    roots,
    rootsLabel,
  );
  return tabs.map((tab, index) => {
    const title = titles[index] ?? { name: "", start: "", middle: "", title: "" };
    return {
      id: tab.id,
      label: title.title,
      text: title.name,
      start: title.start,
      middle: title.middle,
      locked: tab.locked,
      closable: canClose(tab.id),
      ...tabIcon(folderOf(tab)),
    };
  });
}

const ENTRY_ICONS = { roots: "roots", locked: "lock", folder: "folder" } as const;

/**
 * The strip's "All tabs" menu (owner decision 2026-12-22): web-core `allTabsEntries` as menu
 * items, the active tab preferred (marked, and focus starts on it), a locked tab with a lock and
 * "locked" in its name.
 */
export function allTabsMenu(
  t: TFunction,
  tabs: readonly Pick<TabState, "id" | "location" | "locked">[],
  activeTabId: string,
  roots: readonly RootDto[],
  label: string = t("panel.allTabs"),
): { readonly label: string; readonly items: readonly MenuItem[] } {
  const item = (entry: AllTabsEntry): MenuItem => ({
    id: entry.id,
    label: entry.locked ? `${entry.title}, ${t("panel.locked")}` : entry.title,
    icon: ENTRY_ICONS[entry.icon],
    preferred: entry.active,
  });
  return {
    label,
    items: allTabsEntries(tabs, activeTabId, roots, t("panel.roots")).map(item),
  };
}
