import type { BookmarkDto, RootDto, TabSetDto, VfsPathDto } from "@fdash/contracts";
import { TabStrip } from "@fdash/ui-kit";
import {
  activeTab,
  currentPageIndex,
  type Page,
  type PagerView,
  pages,
  singleTabStrip,
  type TabLocation,
  type TabState,
  type WorkspaceState,
} from "@fdash/web-core";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useDropTarget, useListDraggable } from "../features/drag/drop-targets.tsx";
import { useTouchGestures } from "../features/gestures/use-touch-gestures.ts";
import { type PanelView, usePanelView } from "../features/panel/use-panel-view.ts";
import { BookmarksView } from "./bookmarks-view.tsx";
import { Pager } from "./pager.tsx";
import { type Formats, type ListEvents, StatusLine, TabList, TabPathBar, tabTitle } from "./panel-parts.tsx";

export interface SingleLayoutProps {
  readonly workspace: WorkspaceState;
  readonly pagerView: PagerView;
  /** The listing of the shown tab (the active panel's active tab). */
  readonly view: PanelView;
  readonly roots: readonly RootDto[];
  readonly bookmarks: readonly BookmarkDto[];
  readonly tabSets: readonly TabSetDto[];
  readonly formats: Formats;
  readonly collator: Intl.Collator;
  readonly quickSearch: string | null;
  readonly message: string | null;
  readonly focusToken: number;
  readonly editToken: number;
  readonly list: ListEvents;
  readonly onActivateTab: (tabId: string) => void;
  readonly onNewTab: () => void;
  readonly onNavigate: (location: TabLocation) => void;
  readonly onSubmitPath: (text: string) => void;
  readonly onPathDone: () => void;
  /** The pager came to rest on page `index` of `pages(workspace)`. */
  readonly onSnap: (index: number) => void;
  readonly onTabMenu: (tabId: string) => void;
  readonly onPathMenu: () => void;
  /** A finger was held on a row of the shown list (reported through `list.onRowPress`). */
  readonly onLongPress: () => void;
  readonly onRefresh: () => void;
  readonly canSwipe: () => boolean;
  readonly onOpenFolder: (path: VfsPathDto) => void;
  readonly onOpenTabSet: (tabSetId: string) => void;
  /** Items are being dragged: the tab strip becomes a list of drop targets (brief 11.7 item 8). */
  readonly dragging: boolean;
  readonly viewportWidth: () => number;
}

/**
 * The single layout (brief 11.2, 11.7): one tab strip for both panels' tabs, the shown tab's path
 * bar, its tabs as horizontally paged views with the phantom "Bookmarks" and "New tab" pages, and
 * the status line. The bottom action bar belongs to the shell.
 */
export function SingleLayout(props: SingleLayoutProps) {
  const { t } = useTranslation();
  const { workspace } = props;
  const shown = activeTab(workspace);
  const panelName = (panel: 0 | 1) => (panel === 0 ? t("panel.left") : t("panel.right"));
  const [strip, setStrip] = useState<HTMLElement | null>(null);
  const [pathArea, setPathArea] = useState<HTMLElement | null>(null);
  const [pressedTab, setPressedTab] = useState<string | null>(null);
  const [atTop, setAtTop] = useState(true);
  const [pull, setPull] = useState<"none" | "pulling" | "armed">("none");
  useTouchGestures(strip, {
    viewportWidth: props.viewportWidth,
    onLongPress: () => {
      if (pressedTab !== null) props.onTabMenu(pressedTab);
    },
  });
  useTouchGestures(pathArea, { viewportWidth: props.viewportWidth, onLongPress: props.onPathMenu });

  const all = pages(workspace);
  const current = currentPageIndex(workspace, props.pagerView);
  const stripTabs = singleTabStrip(workspace).flatMap((item, index, items) => {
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
            locked: tab.locked,
            separatorBefore,
          },
        ];
  });

  const renderPage = (page: Page, index: number) => {
    if (page.kind === "bookmarks") {
      return (
        <section aria-label={t("single.bookmarksPage")} className="fd-page-content">
          <BookmarksView
            roots={props.roots}
            bookmarks={props.bookmarks}
            tabSets={props.tabSets}
            onOpen={props.onOpenFolder}
            onOpenTabSet={props.onOpenTabSet}
          />
        </section>
      );
    }
    if (page.kind === "newTab") {
      return (
        <div data-testid="new-tab-page" className="fd-page-content fd-new-tab-page">
          <span aria-hidden="true">+</span> {t("panel.newTab")}
        </div>
      );
    }
    const tab = findTab(workspace, page.tabId);
    if (tab === undefined) return null;
    return index === current ? (
      <ShownTab
        tab={tab}
        name={panelName(page.panel)}
        view={props.view}
        props={props}
        onScrolled={(scrollTop) => setAtTop(scrollTop <= 0)}
      />
    ) : (
      <NeighbourTab tab={tab} name={panelName(page.panel)} props={props} />
    );
  };

  return (
    <div className="fd-single">
      <div ref={setStrip} className="fd-single-strip">
        <TabStrip
          label={t("single.tabs")}
          tabs={stripTabs}
          activeTabId={props.pagerView.bookmarksShown ? "" : shown.id}
          lockedLabel={t("panel.locked")}
          newTabLabel={t("panel.newTab")}
          onActivate={props.onActivateTab}
          onNewTab={props.onNewTab}
          onTabPress={setPressedTab}
          onTabMenu={props.onTabMenu}
        />
      </div>
      <div ref={setPathArea} className="fd-single-path">
        <TabPathBar
          tab={shown}
          roots={props.roots}
          label={t("panel.path", { panel: panelName(workspace.activePanel) })}
          editToken={props.editToken}
          onNavigate={props.onNavigate}
          onSubmitPath={props.onSubmitPath}
          onPathDone={props.onPathDone}
        />
      </div>
      {pull === "none" ? null : (
        <p className="fd-pull" role="status">
          {pull === "armed" ? t("single.releaseToRefresh") : t("single.pullToRefresh")}
        </p>
      )}
      <Pager
        count={all.length}
        current={current}
        keyOf={(index) => pageKey(all[index])}
        renderPage={(index) => {
          const page = all[index];
          return page === undefined ? null : renderPage(page, index);
        }}
        gestures={{
          viewportWidth: props.viewportWidth,
          listAtTop: () => atTop,
          canSwipe: props.canSwipe,
          onLongPress: props.onLongPress,
          onPull: setPull,
          onRefresh: props.onRefresh,
        }}
        onSnap={props.onSnap}
      />
      {props.dragging ? <DropTargetList workspace={workspace} roots={props.roots} /> : null}
      <StatusLine
        tab={shown}
        view={props.view}
        formats={props.formats}
        label={t("panel.status", { panel: panelName(workspace.activePanel) })}
        quickSearch={props.quickSearch}
        message={props.message}
      />
    </div>
  );
}

function pageKey(page: Page | undefined): string {
  if (page === undefined) return "none";
  return page.kind === "tab" ? `tab-${page.tabId}` : page.kind;
}

function findTab(workspace: WorkspaceState, tabId: string): TabState | undefined {
  return [...workspace.panels[0].tabs, ...workspace.panels[1].tabs].find((tab) => tab.id === tabId);
}

function ShownTab({
  tab,
  name,
  view,
  props,
  onScrolled,
}: {
  readonly tab: TabState;
  readonly name: string;
  readonly view: PanelView;
  readonly props: SingleLayoutProps;
  readonly onScrolled: (scrollTop: number) => void;
}) {
  const drag = useListDraggable("list-shown");
  return (
    <section aria-label={name} className="fd-page-content" ref={drag.setNodeRef} {...drag.listeners}>
      <TabList
        tab={tab}
        view={view}
        roots={props.roots}
        formats={props.formats}
        active
        focusToken={props.focusToken}
        variant="compact"
        {...props.list}
        onScrolled={onScrolled}
      />
    </section>
  );
}

const ignore = () => undefined;

/** A tab next to the shown one: rendered for paging, but out of reach (inert) until shown. */
function NeighbourTab({
  tab,
  name,
  props,
}: {
  readonly tab: TabState;
  readonly name: string;
  readonly props: SingleLayoutProps;
}) {
  const view = usePanelView(tab, props.collator);
  return (
    <section aria-label={name} className="fd-page-content">
      <TabList
        tab={tab}
        view={view}
        roots={props.roots}
        formats={props.formats}
        active={false}
        focusToken={0}
        variant="compact"
        onRowClick={ignore}
        onRowOpen={ignore}
        onSort={ignore}
        onFocus={ignore}
        onPageSize={ignore}
        onDownloadCurrent={ignore}
      />
    </section>
  );
}

/** While items are dragged, every tab is a large drop target (brief 11.7 item 8). */
function DropTargetList({
  workspace,
  roots,
}: {
  readonly workspace: WorkspaceState;
  readonly roots: readonly RootDto[];
}) {
  const { t } = useTranslation();
  const tabs = [...workspace.panels[0].tabs, ...workspace.panels[1].tabs];
  return (
    <div className="fd-drop-targets">
      <p>{t("single.dropOnTab")}</p>
      <ul aria-label={t("single.dropTargets")}>
        {tabs.map((tab) => (
          <DropTargetItem
            key={tab.id}
            tabId={tab.id}
            title={tabTitle(tab.location, roots, t("panel.roots"))}
          />
        ))}
      </ul>
    </div>
  );
}

function DropTargetItem({ tabId, title }: { readonly tabId: string; readonly title: string }) {
  const drop = useDropTarget(`drop-tab-${tabId}`, { kind: "tab", tabId });
  return (
    <li ref={drop.setNodeRef} aria-label={title} className={drop.isOver ? "fd-drop-over" : undefined}>
      {title}
    </li>
  );
}
