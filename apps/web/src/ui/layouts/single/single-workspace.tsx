import type { BookmarkDto, RootDto, TabSetDto, VfsPathDto } from "@fdash/contracts";
import { cn, PullIndicator, TabStrip } from "@fdash/ui-kit";
import {
  activeTab,
  currentPageIndex,
  findTab,
  type Page,
  type PagerView,
  pages,
  singleTabStrip,
  type TabLocation,
  type WorkspaceState,
} from "@fdash/web-core";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useDropState } from "../../../features/drag/drop-zones.ts";
import { usePullToRefresh } from "../../../features/gestures/use-pull-to-refresh.ts";
import { useTouchGestures } from "../../../features/gestures/use-touch-gestures.ts";
import type { PanelView } from "../../../features/panel/use-panel-view.ts";
import type { BookmarkRowActions } from "../../bookmark-rows.tsx";
import { BookmarksView } from "../../bookmarks-view.tsx";
import {
  type Formats,
  type ListEvents,
  StatusLine,
  TabPathBar,
  tabIcon,
  tabTitle,
} from "../../panel-parts.tsx";
import { Pager } from "./pager.tsx";
import { NeighbourTab, PAGE, pageKey, ShownTab } from "./single-pages.tsx";

export interface SingleWorkspaceProps {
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
  /** Opens the path menu (a long-press on the path, or its ⋮ button, at `anchor`). */
  readonly onPathMenu: (anchor?: HTMLElement) => void;
  /** The path row's star: the shown tab's bookmark hotlist (a sheet on touch). */
  readonly onHotlist: (anchor: HTMLElement) => void;
  readonly starRef: (element: HTMLElement | null) => void;
  /** A finger was held on a row of the shown list (reported through `list.onRowPress`). */
  readonly onLongPress: () => void;
  readonly onRefresh: () => void;
  /** Whether a horizontal swipe may page now, given whether items are dragged. */
  readonly canSwipe: (dragging: boolean) => boolean;
  readonly onOpenFolder: (path: VfsPathDto) => void;
  readonly onOpenTabSet: (tabSetId: string) => void;
  /** The buttons after each bookmark of the "Bookmarks" page (move, remove). */
  readonly bookmarkActions: BookmarkRowActions;
  readonly viewportWidth: () => number;
}

/**
 * The workspace of the single layout (brief 11.2, 11.7): one tab strip for both panels' tabs, the
 * shown tab's path bar, its tabs as horizontally paged views with the phantom "Bookmarks" and "New
 * tab" pages, and the status line. The header and the action bar belong to `SingleLayout`.
 */
export function SingleWorkspace(props: SingleWorkspaceProps) {
  const { t } = useTranslation();
  const { workspace } = props;
  const shown = activeTab(workspace);
  const panelName = (panel: 0 | 1) => (panel === 0 ? t("panel.left") : t("panel.right"));
  const [strip, setStrip] = useState<HTMLElement | null>(null);
  const [pathArea, setPathArea] = useState<HTMLElement | null>(null);
  const [pressedTab, setPressedTab] = useState<string | null>(null);
  // The shown list's scrolling element: pull to refresh starts only at its top, read when the
  // finger goes down (a tab shown after another was scrolled starts at its own top, W-2).
  const shownList = useRef<HTMLDivElement | null>(null);
  const pull = usePullToRefresh(props.view.fetching, props.onRefresh);
  // While items are dragged, the strip's tabs are drop targets that spring open (owner decision
  // 2026-12-21); the drag layer says which one is under the finger.
  const { zones, highlight, dragging } = useDropState();
  useTouchGestures(strip, {
    viewportWidth: props.viewportWidth,
    onLongPress: () => {
      if (pressedTab !== null) props.onTabMenu(pressedTab);
    },
  });
  useTouchGestures(pathArea, { viewportWidth: props.viewportWidth, onLongPress: () => props.onPathMenu() });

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
            ...tabIcon(tab.location),
            locked: tab.locked,
            separatorBefore,
          },
        ];
  });

  const renderPage = (page: Page, index: number) => {
    if (page.kind === "bookmarks") {
      return (
        <section aria-label={t("single.bookmarksPage")} className={PAGE}>
          <BookmarksView
            roots={props.roots}
            bookmarks={props.bookmarks}
            tabSets={props.tabSets}
            onOpen={props.onOpenFolder}
            onOpenTabSet={props.onOpenTabSet}
            bookmarkActions={props.bookmarkActions}
          />
        </section>
      );
    }
    if (page.kind === "newTab") {
      return (
        <div
          data-testid="new-tab-page"
          className={cn(PAGE, "place-content-center text-center text-lg text-muted-fg")}
        >
          <span aria-hidden="true">+</span> {t("panel.newTab")}
        </div>
      );
    }
    const tab = findTab(workspace, page.tabId);
    if (tab === undefined) return null;
    return index === current ? (
      <ShownTab
        tab={tab}
        panel={page.panel}
        name={panelName(page.panel)}
        view={props.view}
        props={props}
        listRef={shownList}
      />
    ) : (
      <NeighbourTab tab={tab} name={panelName(page.panel)} props={props} />
    );
  };

  return (
    <div className="relative grid h-full min-w-0 grid-cols-[minmax(0,1fr)] grid-rows-[auto_auto_minmax(0,1fr)_auto]">
      <div ref={setStrip} className="min-w-0">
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
          tabRef={(tabId, element) => zones.tab(tabId, element)}
          dropTabId={highlight?.kind === "tab" ? highlight.tabId : null}
        />
      </div>
      <div ref={setPathArea} className="min-w-0">
        <TabPathBar
          tab={shown}
          roots={props.roots}
          label={t("panel.path", { panel: panelName(workspace.activePanel) })}
          editToken={props.editToken}
          onNavigate={props.onNavigate}
          onSubmitPath={props.onSubmitPath}
          onPathDone={props.onPathDone}
          onPathMenu={(anchor) => props.onPathMenu(anchor)}
          bookmarks={props.bookmarks}
          onHotlist={props.onHotlist}
          starRef={props.starRef}
        />
      </div>
      {/* The spinner slides over the list; nothing moves when it shows (W-3). */}
      <div className="relative grid min-h-0 min-w-0 overflow-hidden">
        <PullIndicator
          {...pull.indicator}
          name={t("single.pullStatus")}
          label={
            pull.indicator.phase === "refreshing"
              ? t("single.refreshing")
              : pull.indicator.phase === "armed"
                ? t("single.releaseToRefresh")
                : t("single.pullToRefresh")
          }
        />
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
            listAtTop: () => shownList.current !== null && shownList.current.scrollTop <= 0,
            canSwipe: () => props.canSwipe(dragging),
            onLongPress: props.onLongPress,
            onPull: pull.onPull,
            onRefresh: pull.onRefresh,
          }}
          onSnap={props.onSnap}
        />
      </div>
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
