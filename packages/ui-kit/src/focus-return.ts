import { useRef } from "react";
import { startOnPrimary } from "./dialog-primary.ts";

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
 * these overlays do not have.
 */
export function useFocusReturn(): AutoFocusHandlers {
  const previous = useRef<Element | null>(null);
  return {
    onOpenAutoFocus: (event) => {
      const content = event.currentTarget;
      if (!(content instanceof HTMLElement)) return;
      // Radix fires this before it moves focus, so the active element is still the one to return to.
      previous.current = content.ownerDocument.activeElement;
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
