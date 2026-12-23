// The preload of the desktop app's window (sandboxed, context isolation): exposes the desktop
// bridge (`window.fdashDesktop`, apps/web `infrastructure/desktop/desktop-bridge.ts`) and nothing
// of Electron or Node. A CommonJS script: sandboxed preloads cannot be modules.
const { contextBridge, ipcRenderer } = require("electron") as typeof import("electron");

/** The page's window, as far as this script uses it (the project has no DOM types). */
declare const window: {
  postMessage(message: unknown, targetOrigin: string, transfer: readonly unknown[]): void;
  readonly location: { readonly origin: string };
};

const CHANNEL_MESSAGE = "fdash:core-channel";
const VERSION_ARGUMENT = "--fdash-desktop-version=";
const desktopVersion =
  process.argv.find((argument) => argument.startsWith(VERSION_ARGUMENT))?.slice(VERSION_ARGUMENT.length) ??
  "unknown";

// A channel to the core (now, and after every restart of the core) goes to the page's own window.
ipcRenderer.on(CHANNEL_MESSAGE, (event) => {
  window.postMessage(CHANNEL_MESSAGE, window.location.origin, [...event.ports]);
});

const systemThemeListeners: (() => void)[] = [];
ipcRenderer.on("fdash:system-theme", () => {
  for (const listener of systemThemeListeners) listener();
});

contextBridge.exposeInMainWorld("fdashDesktop", {
  desktopVersion,
  requestChannel: () => ipcRenderer.send("fdash:request-channel"),
  setWindowControls: (colors: { readonly color: unknown; readonly symbolColor: unknown }) =>
    ipcRenderer.send("fdash:window-controls", {
      color: String(colors.color),
      symbolColor: String(colors.symbolColor),
    }),
  onSystemThemeChange: (listener: unknown) => {
    if (typeof listener === "function") systemThemeListeners.push(() => listener());
  },
});
