import type { UserSettingsDto } from "@fdash-app/contracts";
import {
  type DeviceState,
  type Platform,
  placeTab,
  SPRING_LOAD_TICK_MS,
  type TabPlaceContext,
  type WorkspaceState,
} from "@fdash-app/web-core";
import { type RefObject, useState } from "react";
import type { DragEnvironment } from "../features/drag/drag-environment.ts";
import type { DragLayerProps, PressedRow } from "../features/drag/drag-layer.tsx";
import type { DropQuestion } from "../features/drag/drop-menu.tsx";
import { useDropActions } from "../features/files/use-drop-actions.ts";
import type { FileActionEvents, useFileActions } from "../features/files/use-file-actions.ts";
import type { WorkspaceStore } from "../features/workspace/workspace-store.ts";

interface ShellDragInput {
  readonly store: WorkspaceStore;
  readonly workspace: WorkspaceState;
  readonly views: DragLayerProps["views"];
  readonly pressed: RefObject<PressedRow | null>;
  readonly isWritable: DragLayerProps["isWritable"];
  readonly platform: Platform;
  readonly events: FileActionEvents;
  readonly files: ReturnType<typeof useFileActions>;
  readonly environment: DragEnvironment | undefined;
  /** What dropping with a finger does (the setting). */
  readonly touchDrop: UserSettingsDto["touchDrop"];
  /** The last choice of the drop menu, and how to keep it. */
  readonly device: { readonly state: DeviceState; readonly save: (state: DeviceState) => void };
  /** The command context: a dropped tab is placed in it (web-core `placeTab`). */
  readonly context: () => TabPlaceContext;
  /** The shell's menus: a finger dragging a tab closes the tab menu its long-press opened. */
  readonly menus: { readonly setMenu: (menu: null) => void };
}

/**
 * What the app shell gives the drag layer: where a drag comes from, what each kind of drop does
 * (a transfer starts the job, files from the computer upload), how a finger's drop is decided
 * (the "Drop on touch" setting, the last choice) and the spring-loaded tab switch.
 */
export function useShellDrag(input: ShellDragInput): Omit<DragLayerProps, "children"> {
  const { store, platform, files, device } = input;
  const drops = useDropActions(
    platform,
    input.events,
    (tabId) => store.dispatch({ type: "select", names: [], mode: "replace", tabId }),
    files,
  );
  // The drop menu outlives the layer: a layout change (a phone turned) remounts the layer.
  const [question, setQuestion] = useState<DropQuestion | null>(null);
  return {
    pressed: input.pressed,
    workspace: input.workspace,
    views: input.views,
    isWritable: input.isWritable,
    ...(input.environment === undefined ? {} : { environment: input.environment }),
    question,
    onQuestion: setQuestion,
    touchDrop: { setting: input.touchDrop, last: device.state.lastTouchDrop },
    onTouchChoice: (mode) => {
      if (mode !== device.state.lastTouchDrop) device.save({ ...device.state, lastTouchDrop: mode });
    },
    now: platform.now,
    onSpringLoad: (tabId) => {
      platform.vibrate(SPRING_LOAD_TICK_MS);
      store.dispatch({ type: "activateTab", tabId });
    },
    onTransfer: (drop) => void drops.transferNow(drop),
    onUpload: (dir, dropped) => void drops.uploadDropped(dir, dropped),
    onTabDrop: (placement) => placeTab(input.context(), placement),
    onTabDragStart: () => input.menus.setMenu(null),
    onDragFrom: ({ panel, name }) => {
      store.dispatch({ type: "focusPanel", panel });
      store.dispatch({ type: "setCursor", name });
    },
  };
}
