import type { RootDto } from "@fdash-app/contracts";
import { cn } from "@fdash-app/ui-kit";
import {
  activeTab,
  currentPageIndex,
  findTab,
  folderData,
  type ListingNarrowing,
  type Page,
  pages,
  type TabLocation,
  type TabState,
  type WorkspaceState,
} from "@fdash-app/web-core";
import { type ReactNode, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useDropState } from "../../../features/drag/drop-zones.ts";
import { useTouchGestures } from "../../../features/gestures/use-touch-gestures.ts";
import type { PanelView } from "../../../features/panel/use-panel-view.ts";
import type { ListGestureListener, ListOverlayProps } from "../../../modules/index.ts";
import { type Formats, type ListEvents, TabPathBar } from "../../panel-parts.tsx";
import { type DrawerFinger, Pager } from "./pager.tsx";
import { NeighbourTab, PAGE, pageKey, ShownTab } from "./single-pages.tsx";

export interface SingleWorkspaceProps {
  readonly workspace: WorkspaceState;
  /** The listing of the shown tab (the active panel's active tab). */
  readonly view: PanelView;
  readonly roots: readonly RootDto[];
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
  /** What feature modules show at the end of the shown tab's path row (the bookmark button). */
  readonly pathRowEnd: ReactNode;
  /** A finger was held on a row of the shown list (reported through `list.onRowPress`). */
  readonly onLongPress: () => void;
  /** Feature modules that follow the gestures on the shown list (pull to refresh). */
  readonly listGesture: ListGestureListener;
  /** What feature modules draw over the shown list (the pull spinner). */
  readonly listOverlay: (props: ListOverlayProps) => ReactNode;
  /** Whether a horizontal swipe may page now, given whether items are dragged. */
  readonly canSwipe: (dragging: boolean) => boolean;
  /** A swipe to the right that pulls in the places drawer (on the first tab, or from the edge). */
  readonly drawer: DrawerFinger;
  readonly viewportWidth: () => number;
}

/**
 * The workspace of the single layout (brief 11.2, 11.7): the shown tab's path bar, its tabs as
 * horizontally paged views with the phantom "New tab" page. The places drawer slides over it
 * (`PlacesDrawer`); a swipe here may pull it in. The header with the
 * tab strip (`PhoneTabs`), the jobs row, the status line and the action bar belong to `SingleLayout`.
 */
export function SingleWorkspace(props: SingleWorkspaceProps) {
  const { t } = useTranslation();
  const { workspace } = props;
  const shown = activeTab(workspace);
  const shownFolder = folderData(shown);
  const panelName = (panel: 0 | 1) => (panel === 0 ? t("panel.left") : t("panel.right"));
  const [pathArea, setPathArea] = useState<HTMLElement | null>(null);
  // The shown list's scrolling element: a pull down counts only at its top, read when the finger
  // goes down (a tab shown after another was scrolled starts at its own top, W-2).
  const shownList = useRef<HTMLDivElement | null>(null);
  // A swipe pages only while no items are dragged.
  const { dragging } = useDropState();
  useTouchGestures(pathArea, { viewportWidth: props.viewportWidth, onLongPress: () => props.onPathMenu() });

  const all = pages(workspace);
  const current = currentPageIndex(workspace);
  const renderPage = (page: Page, index: number) => {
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
    const folder = tab === undefined ? undefined : folderData(tab);
    if (tab === undefined || folder === undefined) return null;
    return index === current ? (
      <ShownTab
        tab={tab}
        folder={folder}
        panel={page.panel}
        name={panelName(page.panel)}
        view={props.view}
        props={props}
        listRef={shownList}
      />
    ) : (
      <NeighbourTab tab={tab} folder={folder} name={panelName(page.panel)} props={props} />
    );
  };

  return (
    <div className="relative grid h-full min-w-0 grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)]">
      <div ref={setPathArea} className="min-w-0">
        {shownFolder === undefined ? null : (
          <TabPathBar
            tabId={shown.id}
            folder={shownFolder}
            roots={props.roots}
            label={t("panel.path", { panel: panelName(workspace.activePanel) })}
            editToken={props.editToken}
            onNavigate={props.onNavigate}
            onSubmitPath={props.onSubmitPath}
            onPathDone={props.onPathDone}
            onPathMenu={(anchor) => props.onPathMenu(anchor)}
            end={props.pathRowEnd}
          />
        )}
      </div>
      {/* What modules draw over the list slides over it; nothing moves when it shows (W-3). */}
      <div className="relative grid min-h-0 min-w-0 overflow-hidden">
        {props.listOverlay({ fetching: props.view.fetching })}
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
            onGesture: props.listGesture.move,
            onEnd: props.listGesture.end,
          }}
          onSnap={props.onSnap}
          drawer={props.drawer}
        />
      </div>
    </div>
  );
}
