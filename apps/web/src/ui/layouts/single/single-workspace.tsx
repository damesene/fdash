import { cn } from "@fdash-app/ui-kit";
import {
  activeTab,
  currentPageIndex,
  findTab,
  type Page,
  pages,
  type WorkspaceState,
} from "@fdash-app/web-core";
import { type ReactNode, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useDropState } from "../../../features/drag/drop-zones.ts";
import { useFrameCover } from "../../../features/frames/frame-desk-context.ts";
import type { PanelView } from "../../../features/panel/use-panel-view.ts";
import type { ListGestureListener, ListOverlayProps } from "../../../modules/index.ts";
import { PAGE, type PagesModel, type PathRowProps } from "../../../tab-kinds/tab-content.ts";
import { contentOf } from "../../../tab-kinds/tab-contents.ts";
import { type DrawerFinger, Pager } from "./pager.tsx";

export interface SingleWorkspaceProps extends PagesModel, Omit<PathRowProps, "tab" | "panelName"> {
  readonly workspace: WorkspaceState;
  /** The listing of the shown tab (the active panel's active tab). */
  readonly view: PanelView;
  /** The pager came to rest on page `index` of `pages(workspace)`. */
  readonly onSnap: (index: number) => void;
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
}

function pageKey(page: Page | undefined): string {
  if (page === undefined) return "none";
  return page.kind === "tab" ? `tab-${page.tabId}` : page.kind;
}

/**
 * The workspace of the single layout (brief 11.2, 11.7): the row its shown tab's kind
 * draws above the pages (a folder's path bar), its tabs as
 * horizontally paged views with the phantom "New tab" page. The places drawer slides over it
 * (`PlacesDrawer`); a swipe here may pull it in. The header with the
 * tab strip (`PhoneTabs`), the jobs row, the status line and the action bar belong to `SingleLayout`.
 */
export function SingleWorkspace(props: SingleWorkspaceProps) {
  const { t } = useTranslation();
  const { workspace } = props;
  const shown = activeTab(workspace);
  const { PathRow } = contentOf(shown);
  const panelName = (panel: 0 | 1) => (panel === 0 ? t("panel.left") : t("panel.right"));
  // The shown list's scrolling element: a pull down counts only at its top, read when the finger
  // goes down (a tab shown after another was scrolled starts at its own top, W-2).
  const shownList = useRef<HTMLDivElement | null>(null);
  // A swipe pages only while no items are dragged.
  const { dragging } = useDropState();
  // A plugin's page lies beside the pager and cannot glide with it: its place shows the file meanwhile.
  const [moving, setMoving] = useState(false);
  useFrameCover(moving ? "hidden" : null);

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
    if (tab === undefined) return null;
    const { Page, Neighbour } = contentOf(tab);
    const name = panelName(page.panel);
    return index === current ? (
      <Page tab={tab} panel={page.panel} name={name} view={props.view} model={props} scrollRef={shownList} />
    ) : (
      <Neighbour tab={tab} name={name} model={props} />
    );
  };

  return (
    <div className="relative grid h-full min-w-0 grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)]">
      {PathRow === null ? (
        <div />
      ) : (
        <PathRow
          tab={shown}
          panelName={panelName(workspace.activePanel)}
          roots={props.roots}
          editToken={props.editToken}
          onNavigate={props.onNavigate}
          onSubmitPath={props.onSubmitPath}
          onPathDone={props.onPathDone}
          onPathMenu={props.onPathMenu}
          pathRowEnd={props.pathRowEnd}
          viewportWidth={props.viewportWidth}
        />
      )}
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
          onMoving={setMoving}
          drawer={props.drawer}
        />
      </div>
    </div>
  );
}
