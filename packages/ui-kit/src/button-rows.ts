/**
 * Where the buttons of a panel are, for walking through them by keyboard: the rows are drawn far apart (the tabs in the
 * window's header, the path row or a page's header in the panel), so each is marked, and what belongs to one panel too.
 */
const AREA = "data-button-area";
const ROW = "data-button-row";

/** A row whose buttons are walked. */
export const BUTTON_ROW_MARK = { [ROW]: "" } as const;

/** What is around rows of the panel `panel`. */
export function buttonArea(panel: number): { readonly "data-button-area": string } {
  return { [AREA]: String(panel) };
}

/** The buttons in the rows of a panel, in the document's order; not those hidden from assistive technology (a tab's X). */
export function buttonsOfPanel(root: ParentNode, panel: number): readonly HTMLElement[] {
  const buttons = root.querySelectorAll<HTMLElement>(`[${AREA}="${panel}"] [${ROW}] button:not(:disabled)`);
  return [...buttons].filter((button) => button.closest("[aria-hidden=true], [inert]") === null);
}
