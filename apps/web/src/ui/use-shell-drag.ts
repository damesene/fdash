import type { Platform, WorkspaceState } from "@fdash/web-core";
import { type RefObject, useState } from "react";
import type { DragEnvironment } from "../features/drag/drag-environment.ts";
import type { DragLayerProps, PressedRow } from "../features/drag/drag-layer.tsx";
import { useDropActions } from "../features/files/use-drop-actions.ts";
import type { FileActionEvents, useFileActions } from "../features/files/use-file-actions.ts";
import { HAPTIC_MS } from "../features/gestures/haptics.ts";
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
}

/**
 * What the app shell gives the drag layer: where a drag comes from, and what each kind of drop
 * does (a mouse drop starts the job at once, a finger's drop on a tab asks, files from the
 * computer upload), and whether a drag is under way.
 */
export function useShellDrag(input: ShellDragInput): {
  readonly drag: Omit<DragLayerProps, "children">;
  readonly dragging: boolean;
} {
  const { store, platform, files } = input;
  const drops = useDropActions(
    platform,
    input.events,
    (tabId) => store.dispatch({ type: "select", names: [], mode: "replace", tabId }),
    files,
  );
  const [dragging, setDragging] = useState(false);
  const drag: Omit<DragLayerProps, "children"> = {
    pressed: input.pressed,
    workspace: input.workspace,
    views: input.views,
    isWritable: input.isWritable,
    ...(input.environment === undefined ? {} : { environment: input.environment }),
    onDragging: setDragging,
    onTransfer: (drop) => void drops.transferNow(drop),
    onUpload: (dir, dropped) => void drops.uploadDropped(dir, dropped),
    onDrop: (action) => {
      platform.vibrate(HAPTIC_MS);
      files.request(action);
    },
    onDragFrom: ({ panel, name }) => {
      store.dispatch({ type: "focusPanel", panel });
      store.dispatch({ type: "setCursor", name });
    },
  };
  return { drag, dragging };
}
