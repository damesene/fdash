import type { ReactNode } from "react";
import { DragLayer, type DragLayerProps } from "../../features/drag/drag-layer.tsx";

/** The shell's parts every layout shows in the same place, built by the app shell. */
export interface ShellFrameSlots {
  /** Under the header: the reload banner (clipboard drafts wait with the jobs). */
  readonly top: ReactNode;
  /** Drag to tab and to the other panel, around the file panels. */
  readonly drag: Omit<DragLayerProps, "children">;
}

export interface ShellFrameProps {
  readonly slots: ShellFrameSlots;
  readonly header: ReactNode;
  readonly bar: ReactNode;
  /** The file panels (a `main` element). */
  readonly children: ReactNode;
}

/**
 * The order of the screen's parts, top to bottom, the same in every layout: the layout's header,
 * the shared notices, its file panels inside the drag layer and its bottom bar (which holds the
 * layout's jobs: the corner of the dual layout, the phone's progress strip).
 */
export function ShellFrame({ slots, header, bar, children }: ShellFrameProps) {
  return (
    <>
      {header}
      {slots.top}
      <DragLayer {...slots.drag}>{children}</DragLayer>
      {bar}
    </>
  );
}
