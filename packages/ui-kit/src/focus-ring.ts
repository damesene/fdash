/**
 * The keyboard focus indicator of every focusable ui-kit control (WCAG 2.4.7 and 2.4.11,
 * docs/progress/m6-accessibility.md item 2): a 2 px ring in `--fd-focus-ring`, 3:1 on every area
 * a control sits on (`theme-tokens.test.ts`), set 2 px off the control by a gap in the surface
 * colour, so it stays apart from a control filled with the accent (a primary button, a preferred
 * menu item). The ring is a box-shadow, which forced colours (Windows high contrast) remove;
 * `outline-hidden` keeps a transparent outline there that the system paints instead. A focusable
 * ui-kit element that hides the browser's outline uses one of these (`styling.test.ts`).
 */
export const FOCUS_RING =
  "outline-none focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface";

/**
 * The ring drawn inside the control, for a control its host clips (a tab, an embedded button, a
 * job tile's parts): no offset outside, and in forced colours an outline inside the edge.
 */
export const FOCUS_RING_INSET =
  "outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus-ring focus-visible:ring-offset-0 forced-colors:focus-visible:outline-2 forced-colors:focus-visible:outline-solid forced-colors:focus-visible:-outline-offset-2";

/**
 * The ring of a focusable element that draws its own outline as its edge (a jobs list row, whose
 * tile outline is its border): the ring inside it, the outline left alone; in forced colours the
 * outline grows thicker while focused.
 */
export const FOCUS_RING_OUTLINED =
  "focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus-ring forced-colors:focus-visible:outline-3";
