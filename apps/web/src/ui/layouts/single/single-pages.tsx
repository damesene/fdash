import type { RootDto } from "@fdash/contracts";
import { cn } from "@fdash/ui-kit";
import type { Page, TabState, WorkspaceState } from "@fdash/web-core";
import type { RefObject } from "react";
import { useTranslation } from "react-i18next";
import { useDropTarget, useListDraggable } from "../../../features/drag/drop-targets.tsx";
import { type PanelView, usePanelView } from "../../../features/panel/use-panel-view.ts";
import { DROP_OVER, type Formats, type ListEvents, TabList, tabTitle } from "../../panel-parts.tsx";

/** Pages of the single layout's pager: the shown tab, its neighbours, and the drop targets of a drag. */

/** What the pages need of the single layout's props. */
export interface PageProps {
  readonly roots: readonly RootDto[];
  readonly formats: Formats;
  readonly collator: Intl.Collator;
  readonly focusToken: number;
  readonly list: ListEvents;
}

export function pageKey(page: Page | undefined): string {
  if (page === undefined) return "none";
  return page.kind === "tab" ? `tab-${page.tabId}` : page.kind;
}

export function findTab(workspace: WorkspaceState, tabId: string): TabState | undefined {
  return [...workspace.panels[0].tabs, ...workspace.panels[1].tabs].find((tab) => tab.id === tabId);
}

/** The tab in view: its list is where touches, long-presses and drags start. */
export function ShownTab({
  tab,
  name,
  view,
  props,
  listRef,
}: {
  readonly tab: TabState;
  readonly name: string;
  readonly view: PanelView;
  readonly props: PageProps;
  readonly listRef: RefObject<HTMLDivElement | null>;
}) {
  const drag = useListDraggable("list-shown");
  return (
    <section aria-label={name} className={PAGE} ref={drag.setNodeRef} {...drag.listeners}>
      <TabList
        tab={tab}
        view={view}
        roots={props.roots}
        formats={props.formats}
        active
        focusToken={props.focusToken}
        variant="compact"
        viewportRef={listRef}
        {...props.list}
      />
    </section>
  );
}

const ignore = () => undefined;

/** A page of the pager: its content fills it and never spills. */
export const PAGE = "grid min-h-0 min-w-0 overflow-hidden";

/** A tab next to the shown one: rendered for paging, but out of reach (inert) until shown. */
export function NeighbourTab({
  tab,
  name,
  props,
}: {
  readonly tab: TabState;
  readonly name: string;
  readonly props: PageProps;
}) {
  const view = usePanelView(tab, props.collator);
  return (
    <section aria-label={name} className={PAGE}>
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
export function DropTargetList({
  workspace,
  roots,
}: {
  readonly workspace: WorkspaceState;
  readonly roots: readonly RootDto[];
}) {
  const { t } = useTranslation();
  const tabs = [...workspace.panels[0].tabs, ...workspace.panels[1].tabs];
  return (
    <div className="absolute inset-0 z-20 overflow-auto bg-bg p-3">
      <p className="mt-0">{t("single.dropOnTab")}</p>
      <ul className="m-0 grid list-none gap-1 p-0" aria-label={t("single.dropTargets")}>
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
    <li
      ref={drop.setNodeRef}
      aria-label={title}
      className={cn(
        "flex min-h-12 items-center rounded-sm border border-border px-3 wrap-anywhere",
        drop.isOver && DROP_OVER,
      )}
    >
      {title}
    </li>
  );
}
