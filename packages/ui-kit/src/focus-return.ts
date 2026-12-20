import { useRef } from "react";

interface AutoFocusHandlers {
  readonly onOpenAutoFocus: (event: Event) => void;
  readonly onCloseAutoFocus: (event: Event) => void;
}

/**
 * Focus handling of an overlay that is shown by mounting it (no Radix trigger): focus starts on the
 * element marked `data-autofocus` (else Radix picks the first control), and when the overlay goes
 * away focus returns to the element that had it before, if that is still in the page.
 * Radix would focus its trigger, which these overlays do not have.
 */
export function useFocusReturn(): AutoFocusHandlers {
  const previous = useRef<Element | null>(null);
  return {
    onOpenAutoFocus: (event) => {
      const content = event.currentTarget;
      if (!(content instanceof HTMLElement)) return;
      // Radix fires this before it moves focus, so the active element is still the one to return to.
      previous.current = content.ownerDocument.activeElement;
      const start = content.querySelector<HTMLElement>("[data-autofocus]");
      if (start !== null) {
        event.preventDefault();
        start.focus();
      }
    },
    onCloseAutoFocus: (event) => {
      event.preventDefault();
      const element = previous.current;
      if (element instanceof HTMLElement && element.isConnected) element.focus({ preventScroll: true });
    },
  };
}
