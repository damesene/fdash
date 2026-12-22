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
