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
  canStartDrag,
  dragPayload,
  dropTargetLocation,
  type EntryNameDto,
  isDropTarget,
  type PanelIndex,
  type WorkspaceState,
} from "@fdash/web-core";
import { type ReactNode, type RefObject, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { DropAction } from "../files/file-actions.ts";
import type { PanelView } from "../panel/use-panel-view.ts";
import { LongPressDragSensor, MouseDragSensor, sensorOptions } from "./drag-sensors.ts";

/**
 * Where the last pointer went down in a list: the panel, and the row (`null`: blank space, the
 * header). A long-press or a drag starts from it.
 */
export interface PressedRow {
  readonly panel: PanelIndex;
  readonly index: number | null;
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
 * moving a few pixels; a finger drags after a long-press on an item already selected. What a drag
 * carries and where a drop goes are decided in web-core (`dragPayload`, `dropTargetLocation`).
 */
export function DragLayer(props: DragLayerProps) {
  const { t } = useTranslation();
  const [dragged, setDragged] = useState<Dragged | null>(null);
  const latest = useRef(props);
  latest.current = props;

  /** The pressed panel's tab and rows, and the row index (`null`: no row). */
  const pressed = () => {
    const at = latest.current.pressed.current;
    if (at === null) return null;
    return {
      panel: at.panel,
      tab: activeTab(latest.current.workspace, at.panel),
      rows: latest.current.views[at.panel].rows,
      index: at.index,
    };
  };

  // The sensors read the latest props through `latest`, so they are made once.
  const [options] = useState(() =>
    sensorOptions({
      canStart: (pointer) => {
        const at = pressed();
        return at !== null && canStartDrag(at.tab, at.rows, at.index, pointer);
      },
    }),
  );
  const sensors = useSensors(
    useSensor(MouseDragSensor, options.mouse),
    useSensor(LongPressDragSensor, options.touch),
  );

  const start = () => {
    const at = pressed();
    const payload = at === null ? null : dragPayload(at.tab, at.rows, at.index);
    if (at === null || payload === null) return;
    if (payload.single !== null) latest.current.onDragFrom({ panel: at.panel, name: payload.single });
    setDragged({
      from: payload.from,
      items: payload.items,
      canMove: latest.current.isWritable(payload.from),
    });
    latest.current.onDragging(true);
  };

  const end = (event: DragEndEvent) => {
    const current = dragged;
    setDragged(null);
    latest.current.onDragging(false);
    const target: unknown = event.over?.data.current;
    if (current === null || !isDropTarget(target)) return;
    const location = dropTargetLocation(latest.current.workspace, target, current.from);
    if (location === null) return;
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
          <div className="pointer-events-none inline-block rounded-sm bg-cursor-active px-2.5 py-1 text-cursor-active-fg">
            {t("drag.items", { count: dragged.items.length })}
          </div>
        )}
      </DragOverlay>
    </DndContext>
  );
}
