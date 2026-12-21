import { useEffect, useRef } from "react";
import { startOnPrimary } from "./dialog-primary.ts";

/** The return target of an overlay that closed in this task (see `useFocusReturn`). */
let handedOver: Element | null = null;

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
 * opens a dialog) returns focus to where the first one would have (the menu's button).
 */
export function useFocusReturn(): AutoFocusHandlers {
  const previous = useRef<Element | null>(null);
  // An overlay that goes away hands its return target to one that opens in the same render (a
  // menu item that opens a dialog): React runs the unmount cleanups before the new overlay's
  // effects, and Radix gives focus back only a task later, when the dialog already holds it.
  useEffect(
    () => () => {
      handedOver = previous.current;
      setTimeout(() => {
        handedOver = null;
      });
    },
    [],
  );
  return {
    onOpenAutoFocus: (event) => {
      const content = event.currentTarget;
      if (!(content instanceof HTMLElement)) return;
      // Radix fires this before it moves focus, so the active element is still the one to return
      // to, unless an overlay that just closed held it (its target is then the one to return to).
      const active = content.ownerDocument.activeElement;
      const usable = active !== null && active !== content.ownerDocument.body && active.isConnected;
      previous.current = usable ? active : (handedOver ?? active);
      const start = content.querySelector<HTMLElement>("[data-autofocus]") ?? startOnPrimary(content);
      if (start !== null) {
        event.preventDefault();
        start.focus();
      }
    },
    onCloseAutoFocus: (event) => {
      event.preventDefault();
      const element = previous.current;
      if (!(element instanceof HTMLElement) || !element.isConnected) return;
      const now = element.ownerDocument.activeElement;
      const content = event.currentTarget;
      const inOverlay = content instanceof Node && now !== null && content.contains(now);
      const taken = now !== null && now !== element.ownerDocument.body && now.isConnected && !inOverlay;
      if (!taken) element.focus({ preventScroll: true });
    },
  };
}
