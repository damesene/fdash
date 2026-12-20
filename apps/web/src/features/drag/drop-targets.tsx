import { useDraggable, useDroppable } from "@dnd-kit/core";
import type { DropTarget } from "@fdash/web-core";
import { useCallback, useLayoutEffect, useRef } from "react";

/** The file list a drag starts from (one draggable per list; the pressed row says what moves). */
export function useListDraggable(id: string) {
  const { listeners, setNodeRef } = useDraggable({ id });
  return { listeners, setNodeRef };
}

/** Makes an element a drop target. */
export function useDropTarget(id: string, target: DropTarget) {
  const { setNodeRef, isOver } = useDroppable({ id, data: target });
  return { setNodeRef, isOver };
}

/**
 * Drop targets on the tab headers of a tab strip. The strip (ui-kit) reports its tab elements
 * through `tabRef`; each tab registers as a droppable here.
 */
export function useTabDropRefs() {
  const nodes = useRef(new Map<string, (element: HTMLElement | null) => void>());
  const elements = useRef(new Map<string, HTMLElement>());
  const tabRef = useCallback((tabId: string, element: HTMLElement | null) => {
    if (element === null) elements.current.delete(tabId);
    else elements.current.set(tabId, element);
    nodes.current.get(tabId)?.(element);
  }, []);
  return { tabRef, nodes: nodes.current, elements: elements.current };
}

/** Registers one tab header as a drop target (renders nothing). */
export function TabDropTarget({
  tabId,
  refs,
}: {
  readonly tabId: string;
  readonly refs: ReturnType<typeof useTabDropRefs>;
}) {
  const target: DropTarget = { kind: "tab", tabId };
  const { setNodeRef } = useDroppable({ id: `tab-${tabId}`, data: target });
  useLayoutEffect(() => {
    refs.nodes.set(tabId, setNodeRef);
    setNodeRef(refs.elements.get(tabId) ?? null);
    return () => {
      refs.nodes.delete(tabId);
    };
  }, [tabId, refs, setNodeRef]);
  return null;
}
