import type { RootDto } from "@fdash-app/contracts";
import type { TabStripTab } from "@fdash-app/ui-kit";
import { type TabState, tabTitles } from "@fdash-app/web-core";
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
    tabs.map((tab) => tab.location),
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
      ...tabIcon(tab.location),
    };
  });
}
