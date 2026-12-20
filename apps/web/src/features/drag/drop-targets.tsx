import { useDraggable, useDroppable } from "@dnd-kit/core";
import type { DropTarget } from "@fdash/web-core";

/** The file list a drag starts from (one draggable per list; the pressed row says what moves). */
export function useListDraggable(id: string) {
  const { listeners, setNodeRef } = useDraggable({ id });
  return { listeners, setNodeRef };
}

/**
 * Makes an element a drop target of a finger's drag (the phone's list of tabs); the mouse finds its
 * targets through `DropZones`.
 */
export function useDropTarget(id: string, target: DropTarget) {
  const { setNodeRef, isOver } = useDroppable({ id, data: target });
  return { setNodeRef, isOver };
}
