/**
 * Where a tab strip's tabs are drawn, for an app dragging a tab over it (owner decision
 * 2026-12-22): the tab under an element, and the tabs' centres in strip order with the separator's
 * (the single layout's strip between its panels' tabs). The app decides the slot from them.
 */

const TAB_ID = "data-strip-tab";
const SEPARATOR = "data-strip-separator";
const DROP_REGION = "data-strip-drop-region";

/** The attribute naming a tab's frame by the tab's id. */
export function stripTabMark(tabId: string): Readonly<Record<string, string>> {
  return { [TAB_ID]: tabId };
}

/** The attribute of the separator between two panels' tabs. */
export const STRIP_SEPARATOR_MARK: Readonly<Record<string, string>> = { [SEPARATOR]: "" };

/**
 * The attribute of the area around a tab strip that takes a dragged tab (owner decision
 * 2026-12-22): a header's column above its panel, the empty space after the tabs and the strip's
 * whole height included, so a tab is dropped anywhere there, never on the file list below.
 */
export const STRIP_DROP_REGION_MARK: Readonly<Record<string, string>> = { [DROP_REGION]: "" };

/** The box a dragged tab is dropped in for the strip `element`: its marked region, else the strip. */
export function stripDropBox(element: HTMLElement): DOMRect {
  const region = element.closest(`[${DROP_REGION}]`) ?? element;
  return region.getBoundingClientRect();
}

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
