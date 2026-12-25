import { useFrameCover } from "./frame-desk-context.ts";

/**
 * What of the shell lies over the pages: a drawer, which keeps the focus out of them, and a floating
 * panel that a press elsewhere closes, a press the app would not see over a page. Menus and dialogs
 * are modal and need nothing here.
 */
export function FrameCovers({ drawer, floating }: { readonly drawer: boolean; readonly floating: boolean }) {
  useFrameCover(drawer ? "all" : floating ? "pointer" : null);
  return null;
}
