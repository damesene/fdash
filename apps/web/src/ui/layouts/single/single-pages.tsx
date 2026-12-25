import type { RootDto } from "@fdash-app/contracts";
import { cn } from "@fdash-app/ui-kit";
import type { FolderData, ListingNarrowing, Page, PanelIndex, TabState } from "@fdash-app/web-core";
import type { RefObject } from "react";
import { useListDraggable } from "../../../features/drag/drop-targets.tsx";
import { useDropState } from "../../../features/drag/drop-zones.ts";
import { type PanelView, usePanelView } from "../../../features/panel/use-panel-view.ts";
import { DROP_OVER, type Formats, type ListEvents, TabList } from "../../panel-parts.tsx";

/** Pages of the single layout's pager: the shown tab and its neighbours. */

/** What the pages need of the single layout's props. */
export interface PageProps {
  readonly roots: readonly RootDto[];
  readonly formats: Formats;
  readonly collator: Intl.Collator;
  /** How a tab's view is narrowed (type to filter): a neighbour shows what it will show. */
  readonly narrowing: (tab: TabState) => ListingNarrowing | null;
  readonly focusToken: number;
  readonly list: ListEvents;
}

export function pageKey(page: Page | undefined): string {
  if (page === undefined) return "none";
  return page.kind === "tab" ? `tab-${page.tabId}` : page.kind;
}

/**
 * The tab in view: its list is where touches, long-presses and drags start, and a drag stays in
 * it (owner decision 2026-12-21): it is its panel's drop zone, its folder rows and the parent row
 * are drop targets, framed like on the desktop, and the page is outlined for a drop on its folder.
 */
export function ShownTab({
  tab,
  folder,
  panel,
  name,
  view,
  props,
  listRef,
}: {
  readonly tab: TabState;
  readonly folder: FolderData;
  readonly panel: PanelIndex;
  readonly name: string;
  readonly view: PanelView;
  readonly props: PageProps;
  readonly listRef: RefObject<HTMLDivElement | null>;
}) {
  const drag = useListDraggable("list-shown");
  const { zones, highlight } = useDropState();
  const here = highlight !== null && "panel" in highlight && highlight.panel === panel;
  return (
    <section
      aria-label={name}
      className={cn(PAGE, here && highlight.kind === "panel" && DROP_OVER)}
      ref={(element) => {
        drag.setNodeRef(element);
        zones.panel(panel, element);
        zones.list(panel, element);
      }}
      {...drag.listeners}
    >
      <TabList
        tabId={tab.id}
        folder={folder}
        view={view}
        roots={props.roots}
        formats={props.formats}
        active
        focusToken={props.focusToken}
        variant="compact"
        viewportRef={listRef}
        dropIndex={here && highlight.kind === "row" ? highlight.index : -1}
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
  folder,
  name,
  props,
}: {
  readonly tab: TabState;
  readonly folder: FolderData;
  readonly name: string;
  readonly props: PageProps;
}) {
  const view = usePanelView(folder, props.collator, props.narrowing(tab));
  return (
    <section aria-label={name} className={PAGE}>
      <TabList
        tabId={tab.id}
        folder={folder}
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
