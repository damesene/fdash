import type { WindowSignal } from "@fdash-app/web-core";

/** The parts of the page's window these signals are read from (tests pass their own). */
export type SignalWindow = Pick<Window, "addEventListener" | "removeEventListener"> & {
  readonly document: Pick<
    Document,
    "addEventListener" | "removeEventListener" | "hasFocus" | "visibilityState"
  >;
};

/**
 * `Platform.onWindowSignal` in a browser and in the desktop app's window. The window also gets
 * `blur` when the focus moves into a frame of the page (a plugin's viewer) and `focus` when it comes
 * back: the document still has the focus then (`hasFocus` counts its frames), so that `blur` is not
 * reported. A page that starts hidden or without the focus reports it at once.
 */
export function onWindowSignal(
  listener: (signal: WindowSignal) => void,
  view: SignalWindow = window,
): () => void {
  const { document } = view;
  const blur = () => {
    if (!document.hasFocus()) listener("blurred");
  };
  const focus = () => listener("focused");
  const visibility = () => listener(document.visibilityState === "hidden" ? "hidden" : "shown");
  view.addEventListener("blur", blur);
  view.addEventListener("focus", focus);
  document.addEventListener("visibilitychange", visibility);
  blur();
  if (document.visibilityState === "hidden") visibility();
  return () => {
    view.removeEventListener("blur", blur);
    view.removeEventListener("focus", focus);
    document.removeEventListener("visibilitychange", visibility);
  };
}
