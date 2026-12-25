import { useEffect, useRef } from "react";
import { startOnPrimary } from "./dialog-primary.ts";

/** The return target of an overlay that closed in this task (see `useFocusReturn`). */
let handedOver: Element | null = null;

/** Leaves a closing overlay's return target to one that opens in the same task. */
function handOver(target: Element | null): void {
  handedOver = target;
  setTimeout(() => {
    handedOver = null;
  });
}

/** Gives the focus back unless something else, outside what is closing, took it meanwhile. */
function giveBack(target: Element | null, closing: EventTarget | null): void {
  if (!(target instanceof HTMLElement) || !target.isConnected) return;
  const now = target.ownerDocument.activeElement;
  const inClosing = closing instanceof Node && now !== null && closing.contains(now);
  const taken = now !== null && now !== target.ownerDocument.body && now.isConnected && !inClosing;
  if (!taken) target.focus({ preventScroll: true });
}

/**
 * Whether a view that appears may take the focus: nothing has it, or what has it is out of reach or a
 * plugin's page (a page that was just left still has it while its view is replaced). A control the user
 * is on (a tab pressed with the mouse, a dialog) keeps it.
 */
export function focusIsFree(element: Element): boolean {
  const now = element.ownerDocument.activeElement;
  if (now === null || now === element.ownerDocument.body || !now.isConnected) return true;
  return now.tagName === "IFRAME" || now.closest("[inert]") !== null;
}

interface AutoFocusHandlers {
  readonly onOpenAutoFocus: (event: Event) => void;
  readonly onCloseAutoFocus: (event: Event) => void;
}

/**
 * Focus handling of an overlay that is shown by mounting it (no Radix trigger): focus starts on the
 * element marked `data-autofocus`, else on a dialog's primary action when its body has no control
 * (`startOnPrimary`), else Radix picks the first control; and when the overlay goes
 * away focus returns to the element that had it before, if that is still in the page and nothing
 * else took focus meanwhile (a menu item that starts editing the path focuses the path field;
 * Radix returns focus a task after the overlay closed). Radix would focus its trigger, which
 * these overlays do not have. An overlay opened from another one as it closes (a menu item that
 * opens a dialog) returns focus to where the first one would have (the menu's button). In an overlay that
 * opened `unasked` the focus starts on the overlay itself, so a key meant for something else presses nothing.
 */
export function useFocusReturn(unasked = false): AutoFocusHandlers {
  const previous = useRef<Element | null>(null);
  // An overlay that goes away hands its return target to one that opens in the same render (a
  // menu item that opens a dialog): React runs the unmount cleanups before the new overlay's
  // effects, and Radix gives focus back only a task later, when the dialog already holds it.
  useEffect(() => () => handOver(previous.current), []);
  return {
    onOpenAutoFocus: (event) => {
      const content = event.currentTarget;
      if (!(content instanceof HTMLElement)) return;
      // Radix fires this before it moves focus, so the active element is still the one to return
      // to, unless an overlay that just closed held it (its target is then the one to return to).
      const active = content.ownerDocument.activeElement;
      const usable = active !== null && active !== content.ownerDocument.body && active.isConnected;
      previous.current = usable ? active : (handedOver ?? active);
      if (unasked) {
        event.preventDefault();
        content.focus();
        return;
      }
      const start = content.querySelector<HTMLElement>("[data-autofocus]") ?? startOnPrimary(content);
      if (start !== null) {
        event.preventDefault();
        start.focus();
      }
    },
    onCloseAutoFocus: (event) => {
      event.preventDefault();
      giveBack(previous.current, event.currentTarget);
    },
  };
}
