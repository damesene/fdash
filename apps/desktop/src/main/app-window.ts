import { BrowserWindow, shell } from "electron";

/** The page of the desktop app: the web app served by the core through the `fdash:` scheme. */
export const APP_URL = "fdash://app/";

/** The title bar's height: the header's (ADR-0028, `env(titlebar-area-height)`). */
const TITLE_BAR_HEIGHT = 36;

export interface AppWindowOptions {
  readonly preload: string;
  readonly desktopVersion: string;
  /** The window buttons' colours until the page reports its theme's. */
  readonly controls: { readonly color: string; readonly symbolColor: string };
}

/**
 * The main window: the header is the title bar (ADR-0028), the OS draws only its buttons over the
 * right (or, on macOS, left) end; the page runs sandboxed with context isolation and only the
 * preload's bridge. Links to the web open in the default browser; the window never navigates away
 * from the app.
 */
export function createAppWindow(options: AppWindowOptions): BrowserWindow {
  const window = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 360,
    minHeight: 400,
    show: false,
    title: "fdash",
    backgroundColor: options.controls.color,
    titleBarStyle: "hidden",
    titleBarOverlay: { ...options.controls, height: TITLE_BAR_HEIGHT },
    webPreferences: {
      preload: options.preload,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
      additionalArguments: [`--fdash-desktop-version=${options.desktopVersion}`],
    },
  });
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://") || url.startsWith("http://")) void shell.openExternal(url);
    return { action: "deny" };
  });
  window.webContents.on("will-navigate", (event, url) => {
    if (!url.startsWith(APP_URL)) event.preventDefault();
  });
  window.once("ready-to-show", () => window.show());
  void window.loadURL(APP_URL);
  return window;
}
