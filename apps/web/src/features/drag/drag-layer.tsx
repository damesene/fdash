import {
  DndContext,
  type DragMoveEvent,
  type DragStartEvent,
  MeasuringStrategy,
  pointerWithin,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import type { VfsPathDto } from "@fdash/contracts";
import { DragBadge } from "@fdash/ui-kit";
import {
  type ActionItem,
  activeTab,
  canStartDrag,
  type DropTarget,
  dragImageMode,
  dragPayload,
  dropOutcome,
  dropVerdict,
  type EntryNameDto,
  isDropTarget,
  type PanelIndex,
  type WorkspaceState,
} from "@fdash/web-core";
import { type ReactNode, type RefObject, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { DropAction } from "../files/file-actions.ts";
import type { PanelView } from "../panel/use-panel-view.ts";
import type { DragEnvironment, DroppedFile } from "./drag-environment.ts";
import { LongPressDragSensor, MouseDragSensor, sensorOptions } from "./drag-sensors.ts";
import { DropStateContext, DropZones } from "./drop-zones.ts";
import { useFileDrop } from "./use-file-drop.ts";

/**
 * Where the last pointer went down in a list: the panel, and the row (`null`: blank space, the
 * header). A long-press or a drag starts from it.
 */
export interface PressedRow {
  readonly panel: PanelIndex;
  readonly index: number | null;
}

/** Items dropped with the mouse: copy or move them there at once. */
export interface DirectDrop {
  readonly items: readonly ActionItem[];
  readonly targetDir: VfsPathDto;
  readonly mode: "copy" | "move";
  /**
   * The tab whose selection was dragged, to clear once the job started (wherever focus is then);
   * `null` when a row outside the selection was dragged alone: the selection stays.
   */
  readonly selectionOf: string | null;
}

export interface DragLayerProps {
  readonly pressed: RefObject<PressedRow | null>;
  readonly workspace: WorkspaceState;
  readonly views: readonly [PanelView, PanelView];
  readonly isWritable: (path: VfsPathDto) => boolean;
  /** Hit tests and keys; without it (component tests) only dnd-kit's drop targets are known. */
  readonly environment?: DragEnvironment;
  readonly onDragging: (dragging: boolean) => void;
  /** A mouse dropped items on a folder: copy, or move with Shift (Total Commander). */
  readonly onTransfer: (drop: DirectDrop) => void;
  /** A finger dropped items on a tab: ask "Copy here" or "Move here" (no Shift on a phone). */
  readonly onDrop: (action: DropAction) => void;
  /** Files from the computer were dropped on a folder: upload them there. */
  readonly onUpload: (targetDir: VfsPathDto, files: Promise<readonly DroppedFile[]>) => void;
  /** A mouse drag started on a row outside the selection: that row moves (the cursor goes there). */
  readonly onDragFrom: (row: { readonly panel: PanelIndex; readonly name: EntryNameDto }) => void;
  readonly children: ReactNode;
}

interface Dragged {
  readonly from: VfsPathDto;
  readonly items: readonly ActionItem[];
  /** The source tab when its selection is dragged, `null` for a single row outside it. */
  readonly selectionOf: string | null;
  readonly pointer: "mouse" | "touch";
  /** Where the pointer was when the drag started. */
  readonly start: { readonly x: number; readonly y: number };
}

interface Over {
  readonly x: number;
  readonly y: number;
  readonly target: DropTarget | null;
}

/**
 * Dragging inside the app (brief 11.5, 11.6, 11.7 item 8; owner decision 2026-12-20). The mouse
 * drags after moving a few pixels; a finger drags after a long-press on an item already selected.
 * The drag image sits at the pointer: copy, move while Shift is held, or "not allowed". With the
 * mouse, what is under the pointer comes from the registered `DropZones` and a drop copies or
 * moves at once; a finger drops on the tab list and is asked. Files dragged in from the computer
 * are uploaded (`useFileDrop`). Every decision is web-core's (`dragPayload`, `dropVerdict`,
 * `dropOutcome`); this layer only reports the pointer and follows the outcome.
 */
export function DragLayer(props: DragLayerProps) {
  const { t } = useTranslation();
  const [dragged, setDragged] = useState<Dragged | null>(null);
  const [over, setOver] = useState<Over | null>(null);
  const [shift, setShift] = useState(false);
  const [cancelled, setCancelled] = useState(false);
  const [zones] = useState(() => new DropZones());
  const latest = useRef(props);
  latest.current = props;

  const context = useMemo(
    () => ({
      workspace: props.workspace,
      rowsOf: (panel: PanelIndex) => props.views[panel].rows,
      isWritable: props.isWritable,
    }),
    [props.workspace, props.views, props.isWritable],
  );
  const fileHighlight = useFileDrop(props.environment, zones, context, props.onUpload);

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

  const environment = props.environment;
  useEffect(() => {
    if (dragged === null || environment === undefined) return undefined;
    return environment.watchKeys({
      shift: (down) => {
        live.current = { ...live.current, shift: down };
        setShift(down);
      },
      escape: () => {
        live.current = { ...live.current, cancelled: true };
        setCancelled(true);
      },
    });
  }, [dragged, environment]);

  /** What a drop now would do (web-core decides); `null` while nothing is under the pointer. */
  const outcomeOf = (now: { dragged: Dragged | null; over: Over | null; shift: boolean }) => {
    if (now.dragged === null || now.over === null || now.over.target === null) return null;
    const items = { from: now.dragged.from, paths: now.dragged.items.map((item) => item.path) };
    const gesture = { pointer: now.dragged.pointer, shift: now.shift };
    return dropOutcome(dropVerdict(context, now.over.target, items, gesture), now.dragged.pointer);
  };
  const outcome = outcomeOf({ dragged, over, shift });
  // dnd-kit may call a handler before the render that follows a state change: handlers read these.
  const live = useRef({ dragged, over, shift, cancelled });
  live.current = { dragged, over, shift, cancelled };
  const highlight = !cancelled && outcome !== null && outcome.kind !== "refused" ? outcome.highlight : null;

  const start = (event: DragStartEvent) => {
    const at = pressed();
    const payload = at === null ? null : dragPayload(at.tab, at.rows, at.index);
    if (at === null || payload === null) return;
    if (payload.single !== null) latest.current.onDragFrom({ panel: at.panel, name: payload.single });
    const activator = startOf(event.activatorEvent);
    const selectionOf = payload.single === null ? at.tab.id : null;
    const next = { from: payload.from, items: payload.items, selectionOf, ...activator };
    live.current = { dragged: next, over: null, shift: activator.shift, cancelled: false };
    setDragged(next);
    setShift(activator.shift);
    setCancelled(false);
    setOver(null);
    latest.current.onDragging(true);
  };

  const move = (event: DragMoveEvent) => {
    const { dragged } = live.current;
    if (dragged === null) return;
    const x = dragged.start.x + event.delta.x;
    const y = dragged.start.y + event.delta.y;
    const fromZones = environment === undefined ? null : zones.targetAt(environment, context.rowsOf, x, y);
    const fromKit: unknown = event.over?.data.current;
    const target =
      dragged.pointer === "mouse" && fromZones !== null ? fromZones : isDropTarget(fromKit) ? fromKit : null;
    live.current = { ...live.current, over: { x, y, target } };
    setOver({ x, y, target });
  };

  const end = () => {
    const current = live.current.dragged;
    const result = live.current.cancelled ? null : outcomeOf(live.current);
    live.current = { dragged: null, over: null, shift: false, cancelled: false };
    setDragged(null);
    setOver(null);
    latest.current.onDragging(false);
    if (current === null || result === null) return;
    const { items } = current;
    if (result.kind === "transfer") {
      const { targetDir, mode } = result;
      latest.current.onTransfer({ items, targetDir, mode, selectionOf: current.selectionOf });
    } else if (result.kind === "ask") {
      latest.current.onDrop({ kind: "drop", items, targetDir: result.targetDir, canMove: result.canMove });
    }
  };

  const count = dragged?.items.length ?? 0;
  const mode = cancelled || outcome === null ? "refused" : dragImageMode(outcome);
  return (
    <DropStateContext.Provider value={{ zones, highlight: highlight ?? fileHighlight }}>
      <DndContext
        sensors={sensors}
        collisionDetection={pointerWithin}
        measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}
        onDragStart={start}
        onDragMove={move}
        onDragEnd={end}
        onDragCancel={() => {
          setDragged(null);
          setOver(null);
          latest.current.onDragging(false);
        }}
      >
        {props.children}
        {dragged === null || over === null || cancelled ? null : (
          <DragBadge
            mode={mode}
            count={String(count)}
            x={over.x}
            y={over.y}
            label={mode === "refused" ? t("drag.refused") : t(`drag.${mode}`, { count })}
          />
        )}
      </DndContext>
    </DropStateContext.Provider>
  );
}

/** The pointer kind, position and Shift of the event that started a drag. */
function startOf(event: Event): Pick<Dragged, "pointer" | "start"> & { readonly shift: boolean } {
  const touch =
    "touches" in event && event.touches instanceof Object ? (event as TouchEvent).touches[0] : undefined;
  if (touch !== undefined)
    return { pointer: "touch", start: { x: touch.clientX, y: touch.clientY }, shift: false };
  const pointer = event as PointerEvent;
  return {
    pointer: pointer.pointerType === "touch" ? "touch" : "mouse",
    start: { x: pointer.clientX, y: pointer.clientY },
    shift: pointer.shiftKey,
  };
}
