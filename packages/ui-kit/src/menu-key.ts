import type { KeyboardEvent } from "react";

/**
 * Whether a key press asks for the focused element's context menu: the ContextMenu key or
 * Shift+F10 (WCAG 2.1.1; docs/progress/m6-accessibility.md item 8). A control that opens its menu
 * on a right click opens it on these keys too, anchored at itself.
 */
export function isMenuKey(event: KeyboardEvent): boolean {
  if (event.ctrlKey || event.altKey || event.metaKey) return false;
  return event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey);
}
