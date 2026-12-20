import {
  DndContext,
  type DragEndEvent,
  DragOverlay,
  MeasuringStrategy,
  pointerWithin,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import type { VfsPathDto } from "@fdash/contracts";
import {
  type ActionItem,
  activeTab,
  type EntryNameDto,
  inSelectionMode,
  type PanelIndex,
  type Row,
  sameLocation,
  sameName,
  type WorkspaceState,
} from "@fdash/web-core";
import { type ReactNode, type RefObject, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { DropAction } from "../files/file-actions.ts";
import type { PanelView } from "../panel/use-panel-view.ts";
import { LongPressDragSensor, MouseDragSensor, sensorOptions } from "./drag-sensors.ts";
import { isDropTarget } from "./drop-targets.tsx";

/** The row a pointer went down on: where a long-press or a drag starts. */
export interface PressedRow {
  readonly panel: PanelIndex;
  readonly index: number;
}

export interface DragLayerProps {
  readonly pressed: RefObject<PressedRow | null>;
  readonly workspace: WorkspaceState;
  readonly views: readonly [PanelView, PanelView];
  readonly isWritable: (path: VfsPathDto) => boolean;
  readonly onDragging: (dragging: boolean) => void;
  /** Items were dropped on a tab or panel: ask "Copy here" or "Move here". */
  readonly onDrop: (action: DropAction) => void;
  /** A mouse drag started on a row outside the selection: that row moves (the cursor goes there). */
  readonly onDragFrom: (row: { readonly panel: PanelIndex; readonly name: EntryNameDto }) => void;
  readonly children: ReactNode;
}

interface Dragged {
  readonly from: VfsPathDto;
  readonly items: readonly ActionItem[];
  readonly canMove: boolean;
}

/**
 * Drag to tab and to the other panel (brief 11.5, 11.7 item 8) with dnd-kit. The mouse drags after
 * moving a few pixels; a finger drags after a long-press on an item already selected. What is
 * dragged is the selection when the pressed row is in it, else (mouse only) the pressed row.
 */
export function DragLayer(props: DragLayerProps) {
  const { t } = useTranslation();
  const [dragged, setDragged] = useState<Dragged | null>(null);
  const latest = useRef(props);
  latest.current = props;

  const pressedRow = (): { tab: ReturnType<typeof activeTab>; row: Row; panel: PanelIndex } | null => {
    const at = latest.current.pressed.current;
    if (at === null) return null;
    const tab = activeTab(latest.current.workspace, at.panel);
    const row = latest.current.views[at.panel].rows[at.index];
    if (tab.location === null || row === undefined || row.kind === "root") return null;
    return { tab, row, panel: at.panel };
  };

  // The sensors read the latest props through `latest`, so they are made once.
  const [options] = useState(() =>
    sensorOptions({
      canStart: (pointer) => {
        const found = pressedRow();
        if (found === null) return false;
        if (pointer === "mouse") return true;
        return (
          inSelectionMode(found.tab) && found.tab.selection.some((name) => sameName(name, found.row.name))
        );
      },
    }),
  );
  const sensors = useSensors(
    useSensor(MouseDragSensor, options.mouse),
    useSensor(LongPressDragSensor, options.touch),
  );

  const start = () => {
    const found = pressedRow();
    if (found === null) return;
    const { tab, row, panel } = found;
    const rows = latest.current.views[panel].rows;
    const inSelection = tab.selection.some((name) => sameName(name, row.name));
    const chosen = inSelection
      ? rows.filter((candidate) => tab.selection.some((name) => sameName(name, candidate.name)))
      : [row];
    if (!inSelection) latest.current.onDragFrom({ panel, name: row.name });
    const location = tab.location;
    if (location === null) return;
    setDragged({
      from: location,
      items: chosen.map((item) => ({ path: item.path, displayName: item.displayName })),
      canMove: latest.current.isWritable(location),
    });
    latest.current.onDragging(true);
  };

  const end = (event: DragEndEvent) => {
    const current = dragged;
    setDragged(null);
    latest.current.onDragging(false);
    const target: unknown = event.over?.data.current;
    if (current === null || !isDropTarget(target)) return;
    const { workspace } = latest.current;
    const location =
      target.kind === "panel"
        ? activeTab(workspace, target.panel).location
        : [...workspace.panels[0].tabs, ...workspace.panels[1].tabs].find((tab) => tab.id === target.tabId)
            ?.location;
    // Dropped where it came from: nothing to do.
    if (location === null || location === undefined || sameLocation(location, current.from)) return;
    latest.current.onDrop({
      kind: "drop",
      items: current.items,
      targetDir: location,
      canMove: current.canMove,
    });
  };

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={pointerWithin}
      measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}
      onDragStart={start}
      onDragEnd={end}
      onDragCancel={() => {
        setDragged(null);
        latest.current.onDragging(false);
      }}
    >
      {props.children}
      <DragOverlay dropAnimation={null}>
        {dragged === null ? null : (
          <div className="fd-drag-preview">{t("drag.items", { count: dragged.items.length })}</div>
        )}
      </DragOverlay>
    </DndContext>
  );
}
