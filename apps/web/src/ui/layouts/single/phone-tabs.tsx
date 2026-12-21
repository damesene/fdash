import type { RootDto } from "@fdash/contracts";
import { TabStrip } from "@fdash/ui-kit";
import { activeTab, findTab, singleTabStrip, type WorkspaceState } from "@fdash/web-core";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useDropState } from "../../../features/drag/drop-zones.ts";
import { useTouchGestures } from "../../../features/gestures/use-touch-gestures.ts";
import { tabIcon, tabTitle } from "../../panel-parts.tsx";

export interface PhoneTabsProps {
  readonly workspace: WorkspaceState;
  /** The phantom "Bookmarks" page is shown: no tab is selected. */
  readonly bookmarksShown: boolean;
  readonly roots: readonly RootDto[];
  readonly onActivateTab: (tabId: string) => void;
  readonly onNewTab: () => void;
  /** A long-press on a tab: its menu. */
  readonly onTabMenu: (tabId: string) => void;
  readonly viewportWidth: () => number;
}

/**
 * The single layout's one tab strip for both panels' tabs, in the phone header after the app menu
 * (owner decision 2026-12-21); it scrolls sideways when the tabs do not fit. While items are
 * dragged, its tabs are drop targets that spring open; the drag layer says which one is under the
 * finger.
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
  const tabs = singleTabStrip(workspace).flatMap((item, index, items) => {
    if (item.kind === "separator") return [];
    const tab = findTab(workspace, item.tabId);
    // The separator goes before the second panel's first tab.
    const separatorBefore = items[index - 1]?.kind === "separator";
    return tab === undefined
      ? []
      : [
          {
            id: tab.id,
            title: tabTitle(tab.location, props.roots, t("panel.roots")),
            ...tabIcon(tab.location),
            locked: tab.locked,
            separatorBefore,
          },
        ];
  });
  return (
    <div ref={setStrip} className="flex min-w-0">
      <TabStrip
        label={t("single.tabs")}
        tabs={tabs}
        activeTabId={props.bookmarksShown ? "" : activeTab(workspace).id}
        lockedLabel={t("panel.locked")}
        newTabLabel={t("panel.newTab")}
        onActivate={props.onActivateTab}
        onNewTab={props.onNewTab}
        onTabPress={setPressedTab}
        onTabMenu={props.onTabMenu}
        tabRef={(tabId, element) => zones.tab(tabId, element)}
        dropTabId={highlight?.kind === "tab" ? highlight.tabId : null}
      />
    </div>
  );
}
