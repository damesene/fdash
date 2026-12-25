import { buttonsOfPanel } from "@fdash-app/ui-kit";
import type { PanelIndex } from "@fdash-app/web-core";

/** The walk going on; one at a time, as there is one focus. */
let walk: { readonly panel: PanelIndex; readonly end: AbortController } | null = null;

/** Whether the focus is on a button that is being walked (`Platform.walkButtons`). */
export function isWalked(target: Element): boolean {
  return (
    walk !== null && buttonsOfPanel(target.ownerDocument, walk.panel).some((button) => button === target)
  );
}

/** Whether an element belongs to a menu or a dialog, which lie over the buttons. */
function isInLayer(target: Element): boolean {
  return target.closest("[role=menu], [role=dialog], [role=alertdialog]") !== null;
}

/** The button a key goes to; `undefined` for other keys. */
function next(buttons: readonly HTMLElement[], from: number, key: string): HTMLElement | undefined {
  if (key === "ArrowRight") return buttons[(from + 1) % buttons.length];
  if (key === "ArrowLeft") return buttons.at(from - 1);
  if (key === "Home") return buttons[0];
  return key === "End" ? buttons.at(-1) : undefined;
}

/**
 * Puts the focus on the first button of a panel and lets the arrow keys walk through them all, as in an ARIA toolbar.
 * It listens before the controls do, so a tab strip does not turn back at its last tab, and only until the focus goes
 * elsewhere: who comes to a button another way finds its usual keys. A menu or dialog that a button opened only
 * interrupts it: the walk goes on when the focus is back.
 */
export function walkButtons(root: Document, panel: PanelIndex, leave: () => void): void {
  walk?.end.abort();
  const [first] = buttonsOfPanel(root, panel);
  if (first === undefined) return;
  const end = new AbortController();
  walk = { panel, end };
  end.signal.addEventListener("abort", () => {
    walk = null;
  });
  const options = { capture: true, signal: end.signal };
  root.addEventListener("pointerdown", () => end.abort(), options);
  root.addEventListener(
    "focusin",
    ({ target }) => {
      if (!(target instanceof Element && (isWalked(target) || isInLayer(target)))) end.abort();
    },
    options,
  );
  root.addEventListener(
    "keydown",
    (event) => {
      if (event.target instanceof Element && isInLayer(event.target)) return;
      const buttons = buttonsOfPanel(root, panel);
      const from = event.target instanceof HTMLElement ? buttons.indexOf(event.target) : -1;
      // The button is gone (a crumb that was opened), and the focus with it.
      if (from === -1) return end.abort();
      if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
      const to = next(buttons, from, event.key);
      if (to === undefined && event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      if (to !== undefined) return to.focus();
      end.abort();
      leave();
    },
    options,
  );
  first.focus();
}
