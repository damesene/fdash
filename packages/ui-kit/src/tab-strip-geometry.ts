/**
 * Where a tab strip's tabs are drawn, for an app dragging a tab over it (owner decision
 * 2026-12-22): the tab under an element, and the tabs' centres in strip order with the separator's
 * (the single layout's strip between its panels' tabs). The app decides the slot from them.
 */

const TAB_ID = "data-strip-tab";
const SEPARATOR = "data-strip-separator";

/** The attribute naming a tab's frame by the tab's id. */
export function stripTabMark(tabId: string): Readonly<Record<string, string>> {
  return { [TAB_ID]: tabId };
}

/** The attribute of the separator between two panels' tabs. */
export const STRIP_SEPARATOR_MARK: Readonly<Record<string, string>> = { [SEPARATOR]: "" };

/** The id of the tab an element belongs to (its frame or anything in it), or `null`. */
export function stripTabAt(element: Element | null): string | null {
  return element?.closest(`[${TAB_ID}]`)?.getAttribute(TAB_ID) ?? null;
}

export interface StripGeometry {
  readonly tabs: readonly { readonly tabId: string; readonly centre: number }[];
  /** The separator's horizontal centre, `null` without one. */
  readonly separator: number | null;
}

/** The tabs of the strip in or around `element`, in viewport coordinates. */
export function stripGeometry(element: HTMLElement): StripGeometry {
  const centre = (node: Element) => {
    const box = node.getBoundingClientRect();
    return box.left + box.width / 2;
  };
  const tabs = [...element.querySelectorAll(`[${TAB_ID}]`)].map((node) => ({
    tabId: node.getAttribute(TAB_ID) ?? "",
    centre: centre(node),
  }));
  const separator = element.querySelector(`[${SEPARATOR}]`);
  return { tabs, separator: separator === null ? null : centre(separator) };
}
