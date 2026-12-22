import type { RootDto } from "@fdash-app/contracts";
import { TabStrip } from "@fdash-app/ui-kit";
import { activeTab, canCloseTab, findTab, singleTabStrip, type WorkspaceState } from "@fdash-app/web-core";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useDropState } from "../../../features/drag/drop-zones.ts";
import { useTouchGestures } from "../../../features/gestures/use-touch-gestures.ts";
import { useTabStripDrag } from "../../../features/tab-drag/use-tab-strip-drag.ts";
import { allTabsMenu, stripTabs } from "../../strip-tabs.ts";

export interface PhoneTabsProps {
  readonly workspace: WorkspaceState;
  /** The places drawer ("Bookmarks") is open over the shown tab: no tab is selected. */
  readonly placesOpen: boolean;
  readonly roots: readonly RootDto[];
  readonly onActivateTab: (tabId: string) => void;
  readonly onNewTab: () => void;
  /** A long-press on a tab: its menu. */
  readonly onTabMenu: (tabId: string) => void;
  /** The shown tab's close button. */
  readonly onTabClose: (tabId: string) => void;
  readonly viewportWidth: () => number;
}

/**
 * The single layout's one tab strip for both panels' tabs, in the phone header after the app menu
 * (owner decision 2026-12-21); it scrolls sideways when the tabs do not fit. While items are
 * dragged, its tabs are drop targets that spring open; the drag layer says which one is under the
 * finger. A long-press on a tab opens its menu; moving the finger on drags the tab along the strip,
 * across the separator into the other panel too (`useTabStripDrag`).
 */
export function PhoneTabs(props: PhoneTabsProps) {
  const { t } = useTranslation();
  const { workspace } = props;
  const [strip, setStrip] = useState<HTMLElement | null>(null);
  const [pressedTab, setPressedTab] = useState<string | null>(null);
  const { zones, highlight } = useDropState();
  useTouchGestures(strip, {
    viewportWidth: props.viewportWidth,
    onLongPress: () => {
      if (pressedTab !== null) props.onTabMenu(pressedTab);
    },
  });
  const tabDrag = useTabStripDrag("single", strip);
  // The strip's tabs in order, the second panel's first one after the separator.
  const items = singleTabStrip(workspace);
  const shownTabs = items.flatMap((item) => {
    if (item.kind === "separator") return [];
    const tab = findTab(workspace, item.tabId);
    return tab === undefined ? [] : [tab];
  });
  const separator = items.findIndex((item) => item.kind === "separator");
  const afterSeparator = separator < 0 ? undefined : items[separator + 1];
  const tabs = stripTabs(shownTabs, props.roots, t("panel.roots"), (tabId) =>
    canCloseTab(workspace, tabId),
  ).map((tab) => ({
    ...tab,
    separatorBefore: afterSeparator?.kind === "tab" && afterSeparator.tabId === tab.id,
  }));
  return (
    <div ref={setStrip} className="flex min-w-0">
      <TabStrip
        label={t("single.tabs")}
        tabs={tabs}
        activeTabId={props.placesOpen ? "" : activeTab(workspace).id}
        panelActive
        lockedLabel={t("panel.locked")}
        newTabLabel={t("panel.newTab")}
        closeLabel={(title) => t("panel.closeTab", { title })}
        onActivate={props.onActivateTab}
        onNewTab={props.onNewTab}
        onTabPress={setPressedTab}
        onTabMenu={props.onTabMenu}
        onTabClose={props.onTabClose}
        tabRef={(tabId, element) => zones.tab(tabId, element)}
        dropTabId={highlight?.kind === "tab" ? highlight.tabId : null}
        allTabs={allTabsMenu(t, shownTabs, activeTab(workspace).id, props.roots)}
        {...tabDrag}
      />
    </div>
  );
}
