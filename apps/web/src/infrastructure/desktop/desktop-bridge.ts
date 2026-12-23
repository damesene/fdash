/** The colours of the window buttons the desktop app draws over the header (ADR-0028). */
export interface WindowControlsColors {
  /** Background of the buttons' area, a `#rrggbb` colour. */
  readonly color: string;
  /** The buttons' symbols, a `#rrggbb` colour. */
  readonly symbolColor: string;
}

/**
 * What the desktop app's preload script exposes to the page (`window.fdashDesktop`, through
 * Electron's context bridge): nothing of Node or Electron itself, only these calls.
 */
export interface DesktopBridge {
  /** The desktop app's own version (its release line, `desktop-v*`). */
  readonly desktopVersion: string;
  /**
   * Asks for a channel to the core: it arrives as a `MessagePort` in a window message whose data is
   * {@link CHANNEL_MESSAGE}, now and again after every restart of the core.
   */
  requestChannel(): void;
  setWindowControls(colors: WindowControlsColors): void;
  /** Calls `listener` whenever the operating system's colour scheme changes. */
  onSystemThemeChange(listener: () => void): void;
}

/** The data of the window message that carries a new channel port. */
export const CHANNEL_MESSAGE = "fdash:core-channel";

/** The desktop bridge when the page runs in the desktop app, `undefined` in a browser. */
export function desktopBridge(): DesktopBridge | undefined {
  const candidate = (globalThis as { fdashDesktop?: unknown }).fdashDesktop;
  if (typeof candidate !== "object" || candidate === null) return undefined;
  const bridge = candidate as Partial<DesktopBridge>;
  return typeof bridge.desktopVersion === "string" &&
    typeof bridge.requestChannel === "function" &&
    typeof bridge.setWindowControls === "function" &&
    typeof bridge.onSystemThemeChange === "function"
    ? (bridge as DesktopBridge)
    : undefined;
}
