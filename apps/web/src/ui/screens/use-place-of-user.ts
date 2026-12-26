import { useEffect } from "react";
import { useFrameDesk } from "../../features/frames/frame-desk-context.ts";
import { DIALOG_OF_TAB } from "./screen-buttons.tsx";

/** Whether an element is in the screen of a tab, or in one of its dialogs, which are drawn elsewhere. */
function isInScreen(tabId: string, screen: HTMLElement, element: Element): boolean {
  const dialog = element.closest("[role=dialog]");
  const marked = dialog?.querySelector(`[${DIALOG_OF_TAB}]`)?.getAttribute(DIALOG_OF_TAB);
  return marked === tabId || screen.contains(element);
}

/** Whether the user is in the screen: only then may a preview open for it (ADR-0045). Also takes them out of its field. */
export function usePlaceOfUser(tabId: string, place: { readonly current: HTMLElement | null }): void {
  const desk = useFrameDesk();
  // biome-ignore lint/correctness/useExhaustiveDependencies: `place` is a ref.
  useEffect(
    () =>
      desk.onHasUser(tabId, () => {
        const element = place.current;
        if (element === null || !element.ownerDocument.hasFocus()) return false;
        const { activeElement, body } = element.ownerDocument;
        const isNowhere = activeElement === null || activeElement === body;
        if (!isNowhere && !element.contains(activeElement)) return isInScreen(tabId, element, activeElement);
        return element.closest("[inert], [aria-hidden=true]") === null;
      }),
    [desk, tabId],
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: `place` is a ref.
  useEffect(
    () =>
      desk.onLeaveField(tabId, () => {
        const element = place.current;
        const focused = element?.ownerDocument.activeElement;
        if (element !== null && focused instanceof HTMLElement && isInScreen(tabId, element, focused))
          focused.blur();
      }),
    [desk, tabId],
  );
}
