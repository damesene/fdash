import type { Platform } from "@fdash-app/web-core";
import { browserPlatform } from "../browser-platform.ts";
import type { DesktopBridge, WindowControlsColors } from "./desktop-bridge.ts";

/**
 * `Platform` in the desktop app: the browser's services (the page runs in Chromium), plus the
 * desktop app's version and the window buttons' colours following the theme (ADR-0028). With
 * the theme "system" the colours also follow the operating system's scheme (told by the app).
 */
export function desktopPlatform(bridge: DesktopBridge): Platform {
  let shown: Element | null = null;
  let last = "";
  const sync = () => {
    const colors = shown === null ? undefined : windowControlsColors(shown);
    if (colors === undefined) return;
    const key = `${colors.color} ${colors.symbolColor}`;
    if (key === last) return;
    last = key;
    bridge.setWindowControls(colors);
  };
  // The UI root's attributes carry the theme (`data-theme`): a change recolours the buttons.
  const observer = new MutationObserver(() => requestAnimationFrame(sync));
  bridge.onSystemThemeChange(() => requestAnimationFrame(sync));
  return {
    ...browserPlatform,
    desktopVersion: bridge.desktopVersion,
    followTheme(element) {
      observer.disconnect();
      shown = element instanceof Element ? element : null;
      if (shown !== null) observer.observe(shown, { attributes: true });
      requestAnimationFrame(sync);
    },
  };
}

/**
 * The header's colours as the window buttons need them: the tab strip's background and the text
 * colour, resolved by the browser (`light-dark()` and the theme's `color-scheme`) on an element
 * inside the UI root, as `#rrggbb`.
 */
export function windowControlsColors(root: Element): WindowControlsColors | undefined {
  const probe = root.ownerDocument.createElement("span");
  probe.className = "hidden bg-tabs-bg text-fg";
  root.append(probe);
  const style = root.ownerDocument.defaultView?.getComputedStyle(probe);
  const color = hexColor(style?.backgroundColor ?? "");
  const symbolColor = hexColor(style?.color ?? "");
  probe.remove();
  return color === undefined || symbolColor === undefined ? undefined : { color, symbolColor };
}

/** `rgb(r, g, b)` (as computed styles give colours) as `#rrggbb`; anything else is `undefined`. */
export function hexColor(computed: string): string | undefined {
  const match = /^rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(computed.trim());
  if (match === null) return undefined;
  return `#${match
    .slice(1, 4)
    .map((part) => Number(part).toString(16).padStart(2, "0"))
    .join("")}`;
}
