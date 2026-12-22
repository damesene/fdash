import { createContext, useContext, useEffect, useId, useState } from "react";

/**
 * The pointer's look while something is dragged with a mouse (owner decision 2026-12-22): the
 * closed hand (`grabbing`), or `copy` while a drop would copy. One look for every drag in the app,
 * tabs and files alike.
 */
export type DragCursor = "grabbing" | "copy";

/** The UiRoot's registry of drag cursors: a drag sets its cursor under its id, `null` clears it. */
export type SetDragCursor = (id: string, cursor: DragCursor | null) => void;

export const DragCursorContext = createContext<SetDragCursor>(() => undefined);

/**
 * The drag cursors set now and the one shown (the latest set), kept by the `UiRoot`, which draws
 * it on the whole app through `data-drag-cursor`.
 */
export function useDragCursorState(): { readonly shown: DragCursor | null; readonly set: SetDragCursor } {
  const [cursors, setCursors] = useState<readonly (readonly [string, DragCursor])[]>([]);
  const [set] = useState<SetDragCursor>(() => (id: string, cursor: DragCursor | null) => {
    setCursors((now) => {
      const others = now.filter(([key]) => key !== id);
      const current = now.find(([key]) => key === id)?.[1] ?? null;
      if (current === cursor) return now;
      return cursor === null ? others : [...others, [id, cursor] as const];
    });
  });
  return { shown: cursors.at(-1)?.[1] ?? null, set };
}

/**
 * Shows `cursor` on the whole app while it is not `null` (a drag runs), through the nearest
 * `UiRoot`; it resets when the cursor becomes `null` or the caller unmounts. Several drags may
 * call it; the latest set cursor shows.
 */
export function useDragCursor(cursor: DragCursor | null): void {
  const set = useContext(DragCursorContext);
  const id = useId();
  useEffect(() => {
    if (cursor === null) return undefined;
    set(id, cursor);
    return () => set(id, null);
  }, [cursor, set, id]);
}
