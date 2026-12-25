import type { RootDto } from "@fdash-app/contracts";
import { buttonArea, type MenuAnchor, TabStrip } from "@fdash-app/ui-kit";
import { canCloseTab, type PanelIndex, type PanelState, type WorkspaceState } from "@fdash-app/web-core";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useDropState } from "../../../features/drag/drop-zones.ts";
import { useTouchGestures } from "../../../features/gestures/use-touch-gestures.ts";
import { useTabStripDrag } from "../../../features/tab-drag/use-tab-strip-drag.ts";
import { allTabsMenu, stripTabs } from "../../strip-tabs.ts";
import { panelElementId } from "./panel-element-id.ts";

export interface PanelTabsProps {
  readonly index: PanelIndex;
  readonly panel: PanelState;
  /** The whole workspace (whether a tab may be closed). */
  readonly workspace: WorkspaceState;
  /** The panel is the active one: its active tab carries the accent. */
  readonly active: boolean;
  readonly roots: readonly RootDto[];
  readonly onActivateTab: (tabId: string) => void;
  readonly onNewTab: () => void;
  /** Opens the tab menu of a tab (right-click at the pointer, or a long-press with a finger). */
  readonly onTabMenu: (tabId: string, anchor?: MenuAnchor) => void;
  /** A tab's close button or a middle click on it closes it. */
  readonly onTabClose: (tabId: string) => void;
  readonly viewportWidth: () => number;
}

/**
 * One panel's tab strip in the desktop header, above its panel (owner decision 2026-12-21). Its
 * tabs are drop targets of a drag (`DropZones`); the drag layer says which one is the target now.
 * Its tabs are dragged to reorder them or onto the other strip (`useTabStripDrag`).
 */
export function PanelTabs(props: PanelTabsProps) {
  const { t } = useTranslation();
  const panelName = props.index === 0 ? t("panel.left") : t("panel.right");
  const { zones, highlight } = useDropState();
  const [strip, setStrip] = useState<HTMLElement | null>(null);
  const [pressedTab, setPressedTab] = useState<string | null>(null);
  useTouchGestures(strip, {
    viewportWidth: props.viewportWidth,
    onLongPress: () => {
      if (pressedTab !== null) props.onTabMenu(pressedTab);
    },
  });
  const tabDrag = useTabStripDrag(`panel-${props.index}`, strip);
  const dropTabId =
    highlight?.kind === "tab" && props.panel.tabs.some((candidate) => candidate.id === highlight.tabId)
      ? highlight.tabId
      : null;
  return (
    <div ref={setStrip} {...buttonArea(props.index)} className="flex min-w-0">
      <TabStrip
        label={t("panel.tabs", { panel: panelName })}
        tabs={stripTabs(props.panel.tabs, props.roots, t("panel.roots"), (tabId) =>
          canCloseTab(props.workspace, tabId),
        )}
        activeTabId={props.panel.activeTabId}
        controls={panelElementId(props.index)}
        panelActive={props.active}
        lockedLabel={t("panel.locked")}
        newTabLabel={t("panel.newTab")}
        closeLabel={(title) => t("panel.closeTab", { title })}
        onActivate={props.onActivateTab}
        onNewTab={props.onNewTab}
        onTabPress={setPressedTab}
        onTabMenu={props.onTabMenu}
        onTabClose={props.onTabClose}
        tabRef={(tabId, element) => zones.tab(tabId, element)}
        dropTabId={dropTabId}
        allTabs={allTabsMenu(
          t,
          props.panel.tabs,
          props.panel.activeTabId,
          props.roots,
          t("panel.allTabsOf", { panel: t(props.index === 0 ? "tabMenu.leftPanel" : "tabMenu.rightPanel") }),
        )}
        {...tabDrag}
      />
    </div>
  );
}
