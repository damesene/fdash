/**
 * Where the installed app's window can be dragged when the header is its title bar (the Window
 * Controls Overlay of a PWA, later an Electron window with a hidden title bar; ADR-0028). The
 * header (`TitleBar`) is a drag region; every control in it (`Button` and all that build on it, the
 * tab strip's scroll area) is not, so clicks, taps and scrolling reach it. Outside a title bar the
 * property does nothing. Chromium reads the prefixed name; the plain one is the draft standard.
 */
export const DRAG_REGION = "[-webkit-app-region:drag] [app-region:drag]";

/** Not a drag region: a control inside the title bar (see `DRAG_REGION`). */
export const NO_DRAG_REGION = "[-webkit-app-region:no-drag] [app-region:no-drag]";

/**
 * The height of a header that may be the window's title bar: that of the title bar area plus the
 * header's bottom line, which the OS buttons would cover inside the area; without the overlay the
 * content's (theme.css).
 */
export const HEADER_HEIGHT = "h-(--fd-header-height) min-h-(--fd-header-min-height)";

/**
 * The sides of such a header that stay free for the OS window buttons (and a square that always
 * drags the window), zero without the overlay. The desktop header alone gives them to its two
 * columns instead, which must keep the panels' widths.
 */
export const TITLE_BAR_INSETS = "pr-(--fd-titlebar-end) pl-(--fd-titlebar-start)";
