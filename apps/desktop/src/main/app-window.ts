import { BrowserWindow, type BrowserWindowConstructorOptions, shell } from "electron";
import { APP_URL, isTabWindowUrl } from "./app-url.ts";

/**
 * The title bar's height (ADR-0028, `env(titlebar-area-height)`): the header is that high plus its
 * bottom line, which the buttons' box would cover.
 */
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
 * from the app. When it goes, however it went, so do the windows with its tabs.
 */
export function createAppWindow(options: AppWindowOptions): BrowserWindow {
  const window = new BrowserWindow({ width: 1280, height: 800, ...windowOptions(options) });
  guard(window);
  window.webContents.setWindowOpenHandler(({ url }) => {
    // The page asks for its size; everything else is as in the main window.
    if (isTabWindowUrl(url)) return { action: "allow", overrideBrowserWindowOptions: windowOptions(options) };
    return refuse(url);
  });
  window.webContents.on("did-create-window", (created) => {
    guard(created);
    created.webContents.setWindowOpenHandler(({ url }) => refuse(url));
  });
  window.once("closed", () => {
    for (const other of BrowserWindow.getAllWindows()) other.close();
  });
  void window.loadURL(APP_URL);
  return window;
}

function windowOptions(options: AppWindowOptions): BrowserWindowConstructorOptions {
  return {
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
  };
}

/** No window; an address of the web opens in the default browser. */
function refuse(url: string): { readonly action: "deny" } {
  if (url.startsWith("https://") || url.startsWith("http://")) void shell.openExternal(url);
  return { action: "deny" };
}

/** The window never leaves the app, and shows itself when there is something to see. */
function guard(window: BrowserWindow): void {
  window.webContents.on("will-navigate", (event, url) => {
    if (!url.startsWith(APP_URL)) event.preventDefault();
  });
  window.once("ready-to-show", () => window.show());
}
