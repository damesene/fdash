import { useLayoutEffect, useState } from "react";

/**
 * Where an anchored popup menu stays (owner decision 2026-12-22): inside the region its anchor
 * belongs to, a panel of the dual layout, when it fits there, so a menu opened in the left panel
 * never reaches over the right one; it leaves the region only when it cannot fit in it. A region
 * is an element marked with `MENU_BOUNDARY_MARK` (a panel and its header column); the menu finds
 * the one around its anchor (an element, or the element under a point anchor).
 */
const BOUNDARY = "data-menu-boundary";

/** A menu's anchor (`MenuAnchor` of `menu.tsx`): an element or a virtual point. */
interface Anchor {
  getBoundingClientRect(): DOMRect;
}

/** The attribute that makes an element a region anchored menus stay inside. */
export const MENU_BOUNDARY_MARK: Readonly<Record<string, string>> = { [BOUNDARY]: "" };

function regionOf(anchor: Anchor, document: Document | undefined): Element | null {
  if (anchor instanceof Element) return anchor.closest(`[${BOUNDARY}]`);
  const box = anchor.getBoundingClientRect();
  const under = document?.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
  return under?.closest(`[${BOUNDARY}]`) ?? null;
}

interface Span {
  readonly left: number;
  readonly width: number;
}

/**
 * The collision boundary of a menu at `anchor`: an invisible element as wide as the anchor's
 * region and as tall as the window (only sideways is the menu kept in; up and down it has the
 * whole window), or `null` outside any region. `boundary` is drawn in the menu's portal;
 * `element` goes to the popup's `collisionBoundary`.
 */
export function useMenuBoundary(anchor: Anchor, container: HTMLElement | null) {
  const [span, setSpan] = useState<Span | null>(null);
  const [element, setElement] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const region = regionOf(anchor, container?.ownerDocument);
    const box = region?.getBoundingClientRect();
    setSpan(box === undefined ? null : { left: box.left, width: box.width });
  }, [anchor, container]);
  const boundary =
    span === null ? null : (
      <div
        ref={setElement}
        aria-hidden="true"
        data-testid="menu-boundary"
        className="pointer-events-none fixed inset-y-0 left-(--menu-boundary-left) w-(--menu-boundary-width) invisible"
        style={{ "--menu-boundary-left": `${span.left}px`, "--menu-boundary-width": `${span.width}px` }}
      />
    );
  return { boundary, element: span === null ? null : element };
}
