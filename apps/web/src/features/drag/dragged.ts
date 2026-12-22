import type { VfsPathDto } from "@fdash-app/contracts";
import type { ActionItem } from "@fdash-app/web-core";

/** Items dropped on a folder: copy or move them there now. */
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

/** A drag under way: what it carries and how it started. */
export interface Dragged {
  readonly from: VfsPathDto;
  readonly items: readonly ActionItem[];
  /** The source tab when its selection is dragged, `null` for a single row outside it. */
  readonly selectionOf: string | null;
  readonly pointer: "mouse" | "touch";
  /** Where the pointer was when the drag started. */
  readonly start: { readonly x: number; readonly y: number };
}

/** The pointer kind, position and Shift of the event that started a drag. */
export function startOf(event: Event): Pick<Dragged, "pointer" | "start"> & { readonly shift: boolean } {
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
