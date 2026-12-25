import { folderData } from "@fdash-app/web-core";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useListDraggable } from "../../features/drag/drop-targets.tsx";
import { useDropState } from "../../features/drag/drop-zones.ts";
import { useTouchGestures } from "../../features/gestures/use-touch-gestures.ts";
import { TabList, TabPathBar } from "../../ui/panel-parts.tsx";
import type { PanelContentProps } from "../tab-content.ts";

/**
 * A folder in a panel of the dual layout: the path bar and the file list (brief 11.6). Its rows are
 * drop zones of a drag (`DropZones`); the drag layer says which one is the target now, and it is
 * drawn here. The list is where a drag starts.
 */
export function FolderPanel(props: PanelContentProps) {
  const { t } = useTranslation();
  const { zones, highlight } = useDropState();
  const drag = useListDraggable(`list-${props.index}`);
  const [listArea, setListArea] = useState<HTMLElement | null>(null);
  useTouchGestures(listArea, { viewportWidth: props.viewportWidth, onLongPress: props.onLongPress });
  const folder = folderData(props.tab);
  if (folder === undefined) return null;
  const dropIndex = highlight?.kind === "row" && highlight.panel === props.index ? highlight.index : -1;
  return (
    <div className="grid min-h-0 min-w-0 grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)]">
      <TabPathBar
        tabId={props.tab.id}
        folder={folder}
        roots={props.roots}
        label={t("panel.path", { panel: props.panelName })}
        active={props.active}
        editToken={props.editToken}
        onNavigate={props.onNavigate}
        onSubmitPath={props.onSubmitPath}
        onPathDone={props.onPathDone}
        onPathContextMenu={props.onPathMenu}
        end={props.pathRowEnd}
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
          tabId={props.tab.id}
          folder={folder}
          view={props.view}
          roots={props.roots}
          formats={props.formats}
          active={props.active}
          focusToken={props.focusToken}
          variant="details"
          dropIndex={dropIndex}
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
    </div>
  );
}
