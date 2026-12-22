import type { BackEntries } from "@fdash-app/web-core";
import { useEffect, useRef } from "react";

/**
 * System back ends selection mode in the single layout (brief 11.7 item 5): while `wanted` holds
 * (`backEndsSelection`, web-core), a back entry exists (`BackEntries`, the navigation controller)
 * and using it runs `selection.clear`. When selection mode ends otherwise (Escape, the last item
 * toggled off) the entry is removed, so no stray history entry stays behind. Dialogs add their own
 * back entries on top, so Back closes them first.
 */
export function useSelectionBack(
  backEntries: BackEntries,
  wanted: boolean,
  run: (commandId: string) => void,
): void {
  const runRef = useRef(run);
  runRef.current = run;
  useEffect(() => {
    if (!wanted) return undefined;
    return backEntries.pushBackEntry(() => runRef.current("selection.clear"));
  }, [backEntries, wanted]);
}
