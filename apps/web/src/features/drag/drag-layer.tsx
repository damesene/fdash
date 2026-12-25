import {
  DndContext,
  type DragMoveEvent,
  type DragStartEvent,
  pointerWithin,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import type { VfsPathDto } from "@fdash-app/contracts";
import { DragBadge, fileListViewportIn, useDragCursor } from "@fdash-app/ui-kit";
import {
  activeTab,
  canStartDrag,
  type DropTarget,
  dragImageMode,
  dragPayload,
  dropOutcome,
  dropVerdict,
  type EntryNameDto,
  folderData,
  type PanelIndex,
  scrollsAtEdges,
  type TouchDropPreference,
  type WorkspaceState,
} from "@fdash-app/web-core";
import { type ReactNode, type RefObject, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useFrameCover } from "../frames/frame-desk-context.ts";
import type { PanelView } from "../panel/use-panel-view.ts";
import { TabDragLayer, type TabDragLayerProps } from "../tab-drag/tab-drag-layer.tsx";
import type { DragEnvironment, DroppedItems } from "./drag-environment.ts";
import { LongPressDragSensor, MouseDragSensor, sensorOptions } from "./drag-sensors.ts";
import { type DirectDrop, type Dragged, startOf } from "./dragged.ts";
import { DropMenu, type DropQuestion } from "./drop-menu.tsx";
import { DropStateContext, DropZones } from "./drop-zones.ts";
import { useEdgeScroll } from "./use-edge-scroll.ts";
import { useFileDrop } from "./use-file-drop.ts";
import { useSpringLoad } from "./use-spring-load.ts";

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
  /** Hit tests and keys; without it (component tests) no drop target is found. */
  readonly environment?: DragEnvironment;
  /** What a finger's drop does: the device setting "Drop on touch" and the last choice. */
  readonly touchDrop: TouchDropPreference;
  /**
   * A finger's drop waiting in the drop menu, kept by the shell: the menu stays when the layout
   * changes under it (a phone turned), which remounts this layer.
   */
  readonly question: DropQuestion | null;
  readonly onQuestion: (question: DropQuestion | null) => void;
  /** A choice was made in the drop menu: the next one prefers it. */
  readonly onTouchChoice: (mode: "copy" | "move") => void;
  /** The clock of the spring-loaded tabs (the platform's). */
  readonly now: () => number;
  /** A finger rested on another tab: switch to it, the drag goes on in its list. */
  readonly onSpringLoad: (tabId: string) => void;
  /** Items dropped on a folder: copy or move them there (at once, or as chosen in the drop menu). */
  readonly onTransfer: (drop: DirectDrop) => void;
  /** Files from the computer were dropped on a folder: upload them there. */
  readonly onUpload: (targetDir: VfsPathDto, items: Promise<DroppedItems>) => void;
  /** A mouse drag started on a row outside the selection: that row moves (the cursor goes there). */
  readonly onDragFrom: (row: { readonly panel: PanelIndex; readonly name: EntryNameDto }) => void;
  /** A tab was dropped on a strip (a tab drag, `TabDragLayer`): move or copy it there. */
  readonly onTabDrop: TabDragLayerProps["onDrop"];
  /** A finger began dragging a tab: the menu its long-press opened closes. */
  readonly onTabDragStart: () => void;
  readonly children: ReactNode;
}

interface Over {
  readonly x: number;
  readonly y: number;
  readonly target: DropTarget | null;
}

/**
 * Dragging inside the app (brief 11.5, 11.6, 11.7 item 8; owner decisions 2026-12-20 and
 * 2026-12-21). The mouse drags after moving a few pixels; a finger after a long-press on an item
 * already selected, and the drag stays in the list shown. The drag image sits at the pointer:
 * copy, move or "not allowed". What is under the pointer comes from the registered `DropZones`.
 * A mouse drop copies or moves at once (Shift moves); a finger's drop opens the drop menu at the
 * drop point unless "Drop on touch" says always. A finger resting on another tab switches to it
 * (`useSpringLoad`) and near a list's edge scrolls it (`useEdgeScroll`). Files dragged in from the
 * computer are uploaded (`useFileDrop`). Every decision is web-core's (`dragPayload`,
 * `dropVerdict`, `dropOutcome`, `springLoad`); this layer only reports the pointer and follows.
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
  const finger = useRef<(x: number, y: number) => void>(() => undefined);

  const context = useMemo(
    () => ({
      workspace: props.workspace,
      rowsOf: (panel: PanelIndex) => props.views[panel].rows,
      isWritable: props.isWritable,
    }),
    [props.workspace, props.views, props.isWritable],
  );
  const fileHighlight = useFileDrop(props.environment, zones, context, props.onUpload);
  const springLoad = useSpringLoad(props.now, (tabId) => latest.current.onSpringLoad(tabId));

  /** The pressed panel's tab, its folder and rows, and the row index (`null`: no row). */
  const pressed = () => {
    const at = latest.current.pressed.current;
    if (at === null) return null;
    const tab = activeTab(latest.current.workspace, at.panel);
    const folder = folderData(tab);
    if (folder === undefined) return null;
    return {
      panel: at.panel,
      tabId: tab.id,
      folder,
      rows: latest.current.views[at.panel].rows,
      index: at.index,
    };
  };

  // The sensors read the latest props through `latest`, so they are made once.
  const [options] = useState(() =>
    sensorOptions({
      canStart: (pointer) => {
        const at = pressed();
        return at !== null && canStartDrag(at.folder, at.rows, at.index, pointer);
      },
      onFinger: (x, y) => finger.current(x, y),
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
      ctrl: () => undefined,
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
    const verdict = dropVerdict(context, now.over.target, items, gesture);
    return dropOutcome(verdict, now.dragged.pointer, latest.current.touchDrop);
  };
  const outcome = outcomeOf({ dragged, over, shift });
  // dnd-kit may call a handler before the render that follows a state change: handlers read these.
  const live = useRef({ dragged, over, shift, cancelled });
  live.current = { dragged, over, shift, cancelled };
  const highlight = !cancelled && outcome !== null && outcome.kind !== "refused" ? outcome.highlight : null;

  /** The pointer is at a point: what is under it now, and the spring-loaded tabs. */
  const pointAt = (x: number, y: number) => {
    const { dragged } = live.current;
    if (dragged === null) return;
    const target = environment === undefined ? null : zones.targetAt(environment, context.rowsOf, x, y);
    live.current = { ...live.current, over: { x, y, target } };
    setOver({ x, y, target });
    const shownTabId = activeTab(latest.current.workspace).id;
    springLoad({ target, pointer: dragged.pointer, shownTabId });
  };
  // A finger moved (the sensor reports it); the mouse goes through dnd-kit's move.
  finger.current = (x, y) => {
    if (live.current.dragged?.pointer === "touch") pointAt(x, y);
  };

  useEdgeScroll(
    dragged !== null && scrollsAtEdges(dragged.pointer) && !cancelled,
    () => {
      const at = live.current.over;
      const list = zones.listOf(latest.current.workspace.activePanel);
      const viewport = list === undefined ? null : fileListViewportIn(list);
      return at === null || viewport === null ? null : { list: viewport, x: at.x, y: at.y };
    },
    () => {
      const at = live.current.over;
      if (at !== null) pointAt(at.x, at.y);
    },
  );

  const start = (event: DragStartEvent) => {
    const at = pressed();
    const payload = at === null ? null : dragPayload(at.folder, at.rows, at.index);
    if (at === null || payload === null) return;
    if (payload.single !== null) latest.current.onDragFrom({ panel: at.panel, name: payload.single });
    const activator = startOf(event.activatorEvent);
    const selectionOf = payload.single === null ? at.tabId : null;
    const next = { from: payload.from, items: payload.items, selectionOf, ...activator };
    live.current = { dragged: next, over: null, shift: activator.shift, cancelled: false };
    setDragged(next);
    setShift(activator.shift);
    setCancelled(false);
    setOver(null);
    if (next.pointer === "touch") pointAt(next.start.x, next.start.y);
  };

  const move = (event: DragMoveEvent) => {
    const { dragged } = live.current;
    if (dragged === null || dragged.pointer === "touch") return;
    pointAt(dragged.start.x + event.delta.x, dragged.start.y + event.delta.y);
  };

  const finish = () => {
    live.current = { dragged: null, over: null, shift: false, cancelled: false };
    setDragged(null);
    setOver(null);
    springLoad(null);
  };

  const end = () => {
    const current = live.current.dragged;
    const point = live.current.over;
    const result = live.current.cancelled ? null : outcomeOf(live.current);
    finish();
    if (current === null || point === null || result === null) return;
    const { items, selectionOf } = current;
    if (result.kind === "transfer") {
      latest.current.onTransfer({ items, targetDir: result.targetDir, mode: result.mode, selectionOf });
    } else if (result.kind === "ask") {
      const { targetDir, canMove, preferred } = result;
      const question = { items, targetDir, canMove, preferred, selectionOf, x: point.x, y: point.y };
      latest.current.onQuestion(question);
    }
  };

  const asked = props.question;
  const count = dragged?.items.length ?? 0;
  const mode = cancelled || outcome === null ? "refused" : dragImageMode(outcome);
  // A page under the pointer would keep the drag's moves for itself.
  useFrameCover(dragged === null ? null : "pointer");
  // A mouse drag shows the closed hand, or the copy cursor while a drop would copy (as a tab drag).
  useDragCursor(dragged?.pointer === "mouse" ? (mode === "copy" ? "copy" : "grabbing") : null);
  return (
    <DropStateContext.Provider
      value={{ zones, highlight: highlight ?? fileHighlight, dragging: dragged !== null }}
    >
      <DndContext
        sensors={sensors}
        collisionDetection={pointerWithin}
        // A finger's drag scrolls the list under it itself (`useEdgeScroll`), never the pager.
        autoScroll={false}
        onDragStart={start}
        onDragMove={move}
        onDragEnd={end}
        onDragCancel={finish}
      >
        <TabDragLayer
          workspace={props.workspace}
          environment={props.environment}
          onDrop={props.onTabDrop}
          onTouchDragStart={props.onTabDragStart}
        >
          {props.children}
        </TabDragLayer>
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
      {asked === null ? null : (
        <DropMenu
          question={asked}
          onClose={() => props.onQuestion(null)}
          onChoose={(choice) => {
            const { items, targetDir, selectionOf } = asked;
            latest.current.onTouchChoice(choice);
            latest.current.onTransfer({ items, targetDir, mode: choice, selectionOf });
          }}
        />
      )}
    </DropStateContext.Provider>
  );
}
