import type { ReactNode } from "react";
import { DragLayer, type DragLayerProps } from "../../features/drag/drag-layer.tsx";

/** The shell's parts every layout shows in the same place, built by the app shell. */
export interface ShellFrameSlots {
  /** Under the header: the reload banner and the clipboard drafts. */
  readonly top: ReactNode;
  /** Over the bottom bar: the jobs drawer. */
  readonly bottom: ReactNode;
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
 * the shared notices, its file panels inside the drag layer, the jobs drawer and its bottom bar.
 */
export function ShellFrame({ slots, header, bar, children }: ShellFrameProps) {
  return (
    <>
      {header}
      {slots.top}
      <DragLayer {...slots.drag}>{children}</DragLayer>
      {slots.bottom}
      {bar}
    </>
  );
}
