import type { BookmarkDto, RootDto } from "@fdash/contracts";
import { cn, type MenuAnchor } from "@fdash/ui-kit";
import type { PanelIndex, PanelState, TabLocation } from "@fdash/web-core";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { useListDraggable } from "../../../features/drag/drop-targets.tsx";
import { useDropState } from "../../../features/drag/drop-zones.ts";
import { useTouchGestures } from "../../../features/gestures/use-touch-gestures.ts";
import type { PanelView } from "../../../features/panel/use-panel-view.ts";
import { DROP_OVER, type Formats, type ListEvents, TabList, TabPathBar } from "../../panel-parts.tsx";
import { panelElementId } from "./panel-element-id.ts";

export interface PanelProps extends ListEvents {
  readonly index: PanelIndex;
  readonly panel: PanelState;
  readonly active: boolean;
  readonly view: PanelView;
  readonly roots: readonly RootDto[];
  readonly bookmarks: readonly BookmarkDto[];
  readonly formats: Formats;
  readonly focusToken: number;
  readonly onNavigate: (location: TabLocation) => void;
  readonly onSubmitPath: (text: string) => void;
  /** Changes whenever the path bar should open its text field. */
  readonly editToken: number;
  /** Editing the path ended (Enter or Escape). */
  readonly onPathDone: () => void;
  readonly onPathMenu: (anchor: MenuAnchor) => void;
  /** The path row's star: this panel's bookmark hotlist. */
  readonly onHotlist: (anchor: HTMLElement) => void;
  readonly starRef: (element: HTMLElement | null) => void;
  /** A finger was held on the list (the pressed row was reported through `onRowPress`). */
  readonly onLongPress: () => void;
  readonly viewportWidth: () => number;
  /** What feature modules show at the bottom of the panel (the filter input), under the list. */
  readonly footer: ReactNode;
}

/**
 * One file panel of the dual layout: path bar and file list (brief 11.6); its tabs are in the
 * header above it (`PanelTabs`, owner decision 2026-12-21) and its status line sits under the jobs
 * row with the other panel's (`DualLayout`).
 * The panel and its rows are drop zones of a drag (`DropZones`); the drag layer
 * says which one is the target now, and it is drawn here. Its list is where a drag starts.
 */
export function Panel(props: PanelProps) {
  const { t } = useTranslation();
  const tab = props.panel.tabs.find((candidate) => candidate.id === props.panel.activeTabId);
  if (tab === undefined) throw new Error("Workspace invariant broken: the active tab is not in its panel");
  const panelName = props.index === 0 ? t("panel.left") : t("panel.right");
  const { zones, highlight } = useDropState();
  const drag = useListDraggable(`list-${props.index}`);
  const here = (target: typeof highlight) =>
    target !== null && "panel" in target && target.panel === props.index;
  const [listArea, setListArea] = useState<HTMLElement | null>(null);
  useTouchGestures(listArea, { viewportWidth: props.viewportWidth, onLongPress: props.onLongPress });

  return (
    <section
      id={panelElementId(props.index)}
      ref={(element) => zones.panel(props.index, element)}
      className={cn(
        "grid min-h-0 min-w-0 grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)_auto]",
        highlight?.kind === "panel" && here(highlight) && DROP_OVER,
      )}
      aria-label={panelName}
    >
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
          zones.list(props.index, element);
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
          dropIndex={highlight?.kind === "row" && here(highlight) ? highlight.index : -1}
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
      <div className="min-w-0">{props.footer}</div>
    </section>
  );
}
