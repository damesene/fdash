import { useEffect } from "react";

/** What a press marks: buttons, menu items and tabs (every `Button` is a `<button>`). */
const PRESSABLE = 'button, [role="menuitem"], [role="tab"]';

/** The attribute the press veil keys on (`press-feedback.ts`). */
const PRESSED_ATTRIBUTE = "data-pressed";

interface Pressable {
  closest(selectors: string): Pressable | null;
  matches(selectors: string): boolean;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
}

/**
 * Marks the control under a pressed pointer (mouse, finger or pen) with `data-pressed` until the
 * pointer is lifted or the press is cancelled (a scroll takes it over). CSS `:active` cannot do
 * this everywhere: controls that keep the focus in the file list cancel `pointerdown`, and Safari
 * on iOS applies `:active` to touches only on request. One listener on the document serves every
 * control, so no component handles presses itself.
 */
export function usePressMarks(document: Document | undefined): void {
  useEffect(() => {
    if (document === undefined) return undefined;
    let pressed: Pressable | null = null;
    const release = (): void => {
      pressed?.removeAttribute(PRESSED_ATTRIBUTE);
      pressed = null;
    };
    const press = (event: Event): void => {
      release();
      const target = event.target as Pressable | null;
      const control = typeof target?.closest === "function" ? target.closest(PRESSABLE) : null;
      if (control === null || control.matches(":disabled, [aria-disabled='true']")) return;
      control.setAttribute(PRESSED_ATTRIBUTE, "");
      pressed = control;
    };
    const window = document.defaultView;
    const options = { capture: true, passive: true } as const;
    document.addEventListener("pointerdown", press, options);
    for (const type of ["pointerup", "pointercancel"]) document.addEventListener(type, release, options);
    window?.addEventListener("blur", release);
    return () => {
      release();
      document.removeEventListener("pointerdown", press, options);
      for (const type of ["pointerup", "pointercancel"]) document.removeEventListener(type, release, options);
      window?.removeEventListener("blur", release);
    };
  }, [document]);
}
