import { HoldIndicator } from "@fdash-app/ui-kit";
import type { HoldIndicator as Hold } from "@fdash-app/web-core";
import type { ReactNode } from "react";
import { DragLayer, type DragLayerProps } from "../../features/drag/drag-layer.tsx";
import { InlineEditorProvider } from "../../features/files/inline-editor-context.tsx";
import type { InlineEditorFor } from "../../features/files/use-inline-rename.ts";
import {
  type RowDecorations,
  RowDecorationsProvider,
} from "../../features/panel/row-decorations-context.tsx";

/** The shell's parts every layout shows in the same place, built by the app shell. */
export interface ShellFrameSlots {
  /** Under the header: the reload banner (clipboard drafts wait with the jobs). */
  readonly top: ReactNode;
  /** Drag to tab and to the other panel, around the header (its tabs) and the file panels. */
  readonly drag: Omit<DragLayerProps, "children">;
  /** The ring at the pointer while the right button is held on a row (web-core `holdIndicator`). */
  readonly hold: Hold | null;
  /** The feature modules' row decorations, for every file list of the layout. */
  readonly rowDecorations: RowDecorations;
  /** The rename edited in its row (fine input), for every list of the layout (`useInlineRename`). */
  readonly inlineEditor: InlineEditorFor;
}

export interface ShellFrameProps {
  readonly slots: ShellFrameSlots;
  readonly header: ReactNode;
  readonly bar: ReactNode;
  /** The file panels (a `main` element). */
  readonly children: ReactNode;
  /**
   * Wraps everything below the header (the notices, the file panels and the bottom bar), for what
   * slides over all of it (the phone's places drawer); the parts as they are by default.
   */
  readonly below?: (parts: ReactNode) => ReactNode;
}

/**
 * The order of the screen's parts, top to bottom, the same in every layout: the layout's header
 * (which holds the tabs, drop targets of a drag), the shared notices, its file panels and its
 * bottom bar (which holds the layout's jobs: the corner of the dual layout, the phone's progress
 * strip), all inside the drag layer, the parts below the header optionally wrapped (`below`). Over
 * them, the ring at the pointer while the right button is held on a row.
 */
export function ShellFrame({ slots, header, bar, children, below = (parts) => parts }: ShellFrameProps) {
  return (
    <>
      <DragLayer {...slots.drag}>
        {header}
        <RowDecorationsProvider decorations={slots.rowDecorations}>
          <InlineEditorProvider editorFor={slots.inlineEditor}>
            {below(
              <>
                {slots.top}
                {children}
                {bar}
              </>,
            )}
          </InlineEditorProvider>
        </RowDecorationsProvider>
      </DragLayer>
      {slots.hold === null ? null : (
        <HoldIndicator
          x={slots.hold.x}
          y={slots.hold.y}
          progress={slots.hold.progress}
          durationMs={slots.hold.remainingMs}
        />
      )}
    </>
  );
}
