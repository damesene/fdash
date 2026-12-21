import { useEffect } from "react";

/**
 * Marks an element whose area never shows the browser's own context menu (brief 11.6): the file
 * lists, the tab strip, the path row and fdash's open menus, where the right button is fdash's.
 * Spread it on the element: `<div {...NO_BROWSER_MENU}>`.
 */
export const NO_BROWSER_MENU = { "data-no-browser-menu": "" } as const;

const ZONE = "[data-no-browser-menu]";

/** A text field keeps the browser's menu (copy, paste, spelling), wherever it sits. */
function isTextField(element: Element): boolean {
  if (element instanceof HTMLTextAreaElement) return true;
  if (element instanceof HTMLInputElement) {
    return !["button", "checkbox", "radio", "range", "color", "file", "submit", "reset", "image"].includes(
      element.type,
    );
  }
  return element instanceof HTMLElement && element.isContentEditable;
}

/**
 * Whether the browser's menu for a `contextmenu` event on `target` is kept away:
 * - never on a text field;
 * - on a marked area ({@link NO_BROWSER_MENU});
 * - on the page itself (`html`, `body`): a modal menu takes the pointer from everything else, so a
 *   right button released while fdash's menu is open (Windows sends `contextmenu` on the release)
 *   or pressed beside it lands there;
 * - when the right press it belongs to started on a marked area (`armed`): a right drag that
 *   painted marks and ended over another part of the page.
 */
function keepsBrowserMenuAway(target: EventTarget | null, armed: boolean): boolean {
  if (!(target instanceof Element)) return true;
  if (isTextField(target)) return false;
  const page = target.ownerDocument;
  if (target === page.documentElement || target === page.body) return true;
  return armed || target.closest(ZONE) !== null;
}

/**
 * Keeps the browser's own context menu away by {@link keepsBrowserMenuAway}, in one place for the
 * whole document (UiRoot installs it): browsers send `contextmenu` on the press (Linux, macOS) or
 * on the release (Windows), so the event can reach any element under the pointer by then.
 */
export function useBrowserMenuGuard(page: Document | undefined): void {
  useEffect(() => {
    if (page === undefined) return undefined;
    let armed = false;
    const onPointerDown = (event: PointerEvent) => {
      armed =
        event.button === 2 &&
        event.target instanceof Element &&
        !isTextField(event.target) &&
        event.target.closest(ZONE) !== null;
    };
    const onContextMenu = (event: MouseEvent) => {
      if (keepsBrowserMenuAway(event.target, armed)) event.preventDefault();
      armed = false;
    };
    page.addEventListener("pointerdown", onPointerDown, true);
    page.addEventListener("contextmenu", onContextMenu);
    return () => {
      page.removeEventListener("pointerdown", onPointerDown, true);
      page.removeEventListener("contextmenu", onContextMenu);
    };
  }, [page]);
}
