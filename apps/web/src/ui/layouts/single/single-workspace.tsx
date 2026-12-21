import type { BookmarkDto, RootDto, TabSetDto, VfsPathDto } from "@fdash/contracts";
import { cn, PullIndicator } from "@fdash/ui-kit";
import {
  activeTab,
  currentPageIndex,
  findTab,
  type ListingNarrowing,
  type Page,
  type PagerView,
  pages,
  type TabLocation,
  type TabState,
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
import { type Formats, type ListEvents, TabPathBar } from "../../panel-parts.tsx";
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
  /** How a tab's view is narrowed (type to filter), for the pages beside the shown one. */
  readonly narrowing: (tab: TabState) => ListingNarrowing | null;
  readonly focusToken: number;
  readonly editToken: number;
  readonly list: ListEvents;
  readonly onNavigate: (location: TabLocation) => void;
  readonly onSubmitPath: (text: string) => void;
  readonly onPathDone: () => void;
  /** The pager came to rest on page `index` of `pages(workspace)`. */
  readonly onSnap: (index: number) => void;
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
 * The workspace of the single layout (brief 11.2, 11.7): the shown tab's path bar, its tabs as
 * horizontally paged views with the phantom "Bookmarks" and "New tab" pages. The header with the
 * tab strip (`PhoneTabs`), the jobs row, the status line and the action bar belong to `SingleLayout`.
 */
export function SingleWorkspace(props: SingleWorkspaceProps) {
  const { t } = useTranslation();
  const { workspace } = props;
  const shown = activeTab(workspace);
  const panelName = (panel: 0 | 1) => (panel === 0 ? t("panel.left") : t("panel.right"));
  const [pathArea, setPathArea] = useState<HTMLElement | null>(null);
  // The shown list's scrolling element: pull to refresh starts only at its top, read when the
  // finger goes down (a tab shown after another was scrolled starts at its own top, W-2).
  const shownList = useRef<HTMLDivElement | null>(null);
  const pull = usePullToRefresh(props.view.fetching, props.onRefresh);
  // A swipe pages only while no items are dragged.
  const { dragging } = useDropState();
  useTouchGestures(pathArea, { viewportWidth: props.viewportWidth, onLongPress: () => props.onPathMenu() });

  const all = pages(workspace);
  const current = currentPageIndex(workspace, props.pagerView);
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
    <div className="relative grid h-full min-w-0 grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)]">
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
          label={t("single.pullStatus")}
          text={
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
    </div>
  );
}
