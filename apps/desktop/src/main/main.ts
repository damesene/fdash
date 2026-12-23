import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, protocol, session } from "electron";
import { createAppWindow } from "./app-window.ts";
import { CoreProcess } from "./core-process.ts";
import { installPermissionPolicy } from "./permissions.ts";
import { schemeFetch } from "./scheme-client.ts";
import { TITLE_BAR_COLORS } from "./title-bar-colors.ts";
import { isAppFrame, windowControlsColors } from "./window-controls.ts";

/**
 * The desktop app's main process (ADR-0006): window management, the `fdash:` scheme and the
 * channels between windows and the core. It runs no fdash code of its own: the core runs in a
 * utility process (`CoreProcess`), the UI is the web app in the window.
 */

// Before `ready`: the scheme is standard and secure (a secure context, fetch, CORS for the
// sandboxed plugin pages, streamed bodies).
protocol.registerSchemesAsPrivileged([
  {
    scheme: "fdash",
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
  },
]);

/** The desktop app's version, from its own package.json (`desktop-v*` tags check it). */
const DESKTOP_VERSION = app.getVersion();
/** Where the application files are: the repository in development, `resources/core` when packaged. */
const appDir = app.isPackaged
  ? join(process.resourcesPath, "core")
  : fileURLToPath(new URL("../../../../", import.meta.url));
const DATA_DIR_ARGUMENT = "--fdash-data-dir=";
// The user's data: `fdash` in the OS's application data folder (also in development), or the
// folder given with `--fdash-data-dir=<folder>` (tests, a portable setup). The single instance lock
// belongs to this folder.
app.setPath(
  "userData",
  process.argv.find((argument) => argument.startsWith(DATA_DIR_ARGUMENT))?.slice(DATA_DIR_ARGUMENT.length) ??
    join(app.getPath("appData"), "fdash"),
);

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    const [window] = BrowserWindow.getAllWindows();
    if (window === undefined) return;
    if (window.isMinimized()) window.restore();
    window.focus();
  });
  // Not a top-level await on `whenReady`: `ready` fires only after the entry module finished (spike).
  app.whenReady().then(start, (error: unknown) => fail(String(error)));
}

async function start(): Promise<void> {
  Menu.setApplicationMenu(null);
  installPermissionPolicy(app, session.defaultSession);
  const core = new CoreProcess({
    entry: join(appDir, "apps", "desktop", "dist", "core", "core-main.js"),
    appDir,
    // Not the user data folder itself: Chromium keeps its `Cache` there, fdash its `cache`.
    stateDir: join(app.getPath("userData"), "core"),
    version: await coreVersion(),
    onFailed: fail,
  });
  core.start();
  protocol.handle(
    "fdash",
    schemeFetch((request) => core.sendScheme(request)),
  );
  ipcMain.on("fdash:request-channel", (event) => {
    if (isAppFrame(event.senderFrame, event.sender)) core.connectWindow(event.sender);
  });
  ipcMain.on("fdash:window-controls", (event, colors: unknown) => {
    const checked = windowControlsColors(colors);
    if (checked === undefined || !isAppFrame(event.senderFrame, event.sender)) return;
    BrowserWindow.fromWebContents(event.sender)?.setTitleBarOverlay(checked);
  });
  nativeTheme.on("updated", () => {
    for (const window of BrowserWindow.getAllWindows()) window.webContents.send("fdash:system-theme");
  });
  const dark = nativeTheme.shouldUseDarkColors;
  createAppWindow({
    preload: fileURLToPath(new URL("../preload/preload.cjs", import.meta.url)),
    desktopVersion: DESKTOP_VERSION,
    controls: TITLE_BAR_COLORS[dark ? "dark" : "light"],
  });
  let quitting = false;
  app.on("before-quit", (event) => {
    if (quitting) return;
    event.preventDefault();
    quitting = true;
    void core.stop().finally(() => app.quit());
  });
  app.on("window-all-closed", () => app.quit());
}

/** The core's version: the release build's (`FDASH_VERSION`, or the packaged root package.json), else `dev`. */
async function coreVersion(): Promise<string> {
  if (process.env.FDASH_VERSION !== undefined) return process.env.FDASH_VERSION;
  if (!app.isPackaged) return "dev";
  const manifest = JSON.parse(await readFile(join(appDir, "package.json"), "utf8")) as { version?: unknown };
  return typeof manifest.version === "string" ? manifest.version : "dev";
}

function fail(message: string): void {
  dialog.showErrorBox("fdash cannot start", message);
  app.exit(1);
}
