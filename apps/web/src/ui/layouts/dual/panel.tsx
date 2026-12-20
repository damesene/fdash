import type { BookmarkDto, RootDto } from "@fdash/contracts";
import { cn, type MenuAnchor, TabStrip } from "@fdash/ui-kit";
import type { PanelIndex, PanelState, TabLocation } from "@fdash/web-core";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  TabDropTarget,
  useDropTarget,
  useListDraggable,
  useTabDropRefs,
} from "../../../features/drag/drop-targets.tsx";
import { useTouchGestures } from "../../../features/gestures/use-touch-gestures.ts";
import type { PanelView } from "../../../features/panel/use-panel-view.ts";
import {
  DROP_OVER,
  type Formats,
  type ListEvents,
  StatusLine,
  TabList,
  TabPathBar,
  tabIcon,
  tabTitle,
} from "../../panel-parts.tsx";

export interface PanelProps extends ListEvents {
  readonly index: PanelIndex;
  readonly panel: PanelState;
  readonly active: boolean;
  readonly view: PanelView;
  readonly roots: readonly RootDto[];
  readonly bookmarks: readonly BookmarkDto[];
  readonly formats: Formats;
  readonly quickSearch: string | null;
  readonly focusToken: number;
  readonly message: string | null;
  readonly onActivateTab: (tabId: string) => void;
  readonly onNewTab: () => void;
  readonly onNavigate: (location: TabLocation) => void;
  readonly onSubmitPath: (text: string) => void;
  /** Changes whenever the path bar should open its text field. */
  readonly editToken: number;
  /** Editing the path ended (Enter or Escape). */
  readonly onPathDone: () => void;
  /** Opens the tab menu of a tab (right-click at the pointer, or a long-press with a finger). */
  readonly onTabMenu: (tabId: string, anchor?: MenuAnchor) => void;
  readonly onPathMenu: (anchor: MenuAnchor) => void;
  /** The path row's star: this panel's bookmark hotlist. */
  readonly onHotlist: (anchor: HTMLElement) => void;
  readonly starRef: (element: HTMLElement | null) => void;
  /** A middle click on a tab closes it. */
  readonly onTabClose: (tabId: string) => void;
  /** A finger was held on the list (the pressed row was reported through `onRowPress`). */
  readonly onLongPress: () => void;
  /** The tab a dragged selection is over. */
  readonly dropTabId: string | null;
  readonly viewportWidth: () => number;
}

/**
 * One file panel of the dual layout: tab strip, path bar, file list and status line (brief 11.6).
 * The panel and its tab headers are drop targets of a drag; its list is where a drag starts.
 */
export function Panel(props: PanelProps) {
  const { t } = useTranslation();
  const tab = props.panel.tabs.find((candidate) => candidate.id === props.panel.activeTabId);
  if (tab === undefined) throw new Error("Workspace invariant broken: the active tab is not in its panel");
  const panelName = props.index === 0 ? t("panel.left") : t("panel.right");
  const drop = useDropTarget(`panel-${props.index}`, { kind: "panel", panel: props.index });
  const drag = useListDraggable(`list-${props.index}`);
  const tabDrops = useTabDropRefs();
  const [listArea, setListArea] = useState<HTMLElement | null>(null);
  const [strip, setStrip] = useState<HTMLElement | null>(null);
  const [pressedTab, setPressedTab] = useState<string | null>(null);
  useTouchGestures(listArea, { viewportWidth: props.viewportWidth, onLongPress: props.onLongPress });
  useTouchGestures(strip, {
    viewportWidth: props.viewportWidth,
    onLongPress: () => {
      if (pressedTab !== null) props.onTabMenu(pressedTab);
    },
  });

  return (
    <section
      ref={drop.setNodeRef}
      className={cn(
        "grid min-h-0 min-w-0 grid-cols-[minmax(0,1fr)] grid-rows-[auto_auto_minmax(0,1fr)_auto]",
        drop.isOver && DROP_OVER,
      )}
      aria-label={panelName}
    >
      <div ref={setStrip}>
        <TabStrip
          label={t("panel.tabs", { panel: panelName })}
          tabs={props.panel.tabs.map((candidate) => ({
            id: candidate.id,
            title: tabTitle(candidate.location, props.roots, t("panel.roots")),
            ...tabIcon(candidate.location),
            locked: candidate.locked,
          }))}
          activeTabId={props.panel.activeTabId}
          lockedLabel={t("panel.locked")}
          newTabLabel={t("panel.newTab")}
          onActivate={props.onActivateTab}
          onNewTab={props.onNewTab}
          onTabPress={setPressedTab}
          onTabMenu={props.onTabMenu}
          onTabClose={props.onTabClose}
          tabRef={tabDrops.tabRef}
          dropTabId={props.dropTabId}
        />
      </div>
      {props.panel.tabs.map((candidate) => (
        <TabDropTarget key={candidate.id} tabId={candidate.id} refs={tabDrops} />
      ))}
      <TabPathBar
        tab={tab}
        roots={props.roots}
        label={t("panel.path", { panel: panelName })}
        active={props.active}
        editToken={props.editToken}
        onNavigate={props.onNavigate}
        onSubmitPath={props.onSubmitPath}
        onPathDone={props.onPathDone}
        onPathContextMenu={props.onPathMenu}
        bookmarks={props.bookmarks}
        onHotlist={props.onHotlist}
        starRef={props.starRef}
      />
      <div
        className="grid min-h-0 min-w-0"
        ref={(element) => {
          drag.setNodeRef(element);
          setListArea(element);
        }}
        {...drag.listeners}
      >
        <TabList
          tab={tab}
          view={props.view}
          roots={props.roots}
          formats={props.formats}
          active={props.active}
          focusToken={props.focusToken}
          variant="details"
          onRowClick={props.onRowClick}
          onRowOpen={props.onRowOpen}
          onSort={props.onSort}
          onFocus={props.onFocus}
          onPageSize={props.onPageSize}
          onDownloadCurrent={props.onDownloadCurrent}
          {...(props.onRowPress === undefined ? {} : { onRowPress: props.onRowPress })}
          {...(props.onListPointer === undefined ? {} : { onListPointer: props.onListPointer })}
          {...(props.onListElement === undefined ? {} : { onListElement: props.onListElement })}
        />
      </div>
      <StatusLine
        tab={tab}
        view={props.view}
        formats={props.formats}
        label={t("panel.status", { panel: panelName })}
        quickSearch={props.quickSearch}
        message={props.message}
      />
    </section>
  );
}
