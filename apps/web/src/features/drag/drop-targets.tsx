import { useDraggable } from "@dnd-kit/core";

/** The file list a drag starts from (one draggable per list; the pressed row says what moves). */
export function useListDraggable(id: string) {
  const { listeners, setNodeRef } = useDraggable({ id });
  return { listeners, setNodeRef };
}
