import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  MessageChannelMain,
  nativeTheme,
  protocol,
  session,
  shell,
  type WebContents,
} from "electron";
import { createAppWindow } from "./app-window.ts";
import { chooseCore } from "./core/choose-core.ts";
import { CoreProcess } from "./core/core-process.ts";
import { nativeCoreLauncher } from "./core/native-core.ts";
import type { LaunchCore } from "./core/running-core.ts";
import { launchUtilityCore } from "./core/utility-core.ts";
import { DesktopLog, errorFields } from "./logging/desktop-log.ts";
import { failureDetail } from "./logging/failure-report.ts";
import { RotatingLogFile } from "./logging/rotating-log-file.ts";
import { installPermissionPolicy } from "./permissions.ts";
import { TITLE_BAR_COLORS } from "./title-bar-colors.ts";
import { isAppFrame, windowControlsColors } from "./window-controls.ts";

/**
 * The desktop app's main process (ADR-0006): window management, the `fdash:` scheme and the
 * channels between windows and the core. It runs no fdash code of its own: the core runs in a
 * process of its own (`CoreProcess`), the UI is the web app in the window.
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
// Logs in `<userData>/logs` on every OS (also macOS, whose default is ~/Library/Logs): a test's or
// a portable data folder keeps its own. One file holds the main process's entries and the core's
// output, in the server's JSON shape; it rotates at 5 MiB, keeping 3 older files.
app.setAppLogsPath(join(app.getPath("userData"), "logs"));
const logFile = new RotatingLogFile({
  dir: app.getPath("logs"),
  name: "fdash",
  maxBytes: 5 * 1024 * 1024,
  keep: 3,
});
const log = new DesktopLog({ sink: logFile });
process.on("uncaughtException", (error) => {
  log.error("Uncaught exception in the main process", errorFields(error));
  fail(`The desktop app failed: ${error.message}`);
});
process.on("unhandledRejection", (reason) =>
  log.error("Unhandled rejection in the main process", errorFields(reason)),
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
  log.info("fdash desktop starting", {
    version: DESKTOP_VERSION,
    electron: process.versions.electron,
    platform: process.platform,
    arch: process.arch,
    packaged: app.isPackaged,
  });
  app
    .whenReady()
    .then(start)
    .catch((error: unknown) => {
      log.error("The desktop app cannot start", errorFields(error));
      fail(String(error));
    });
}

async function start(): Promise<void> {
  Menu.setApplicationMenu(null);
  installPermissionPolicy(app, session.defaultSession);
  const core = new CoreProcess<WebContents>({
    launch: coreLauncher(),
    start: {
      appDir,
      // Not the user data folder itself: Chromium keeps its `Cache` there, fdash its `cache`.
      stateDir: join(app.getPath("userData"), "core"),
      version: await coreVersion(),
    },
    openChannel: (contents) => {
      const { port1, port2 } = new MessageChannelMain();
      contents.postMessage("fdash:core-channel", null, [port2]);
      return port1;
    },
    log,
    echo: !app.isPackaged,
    onFailed: fail,
  });
  core.start();
  protocol.handle("fdash", (request) => core.fetch(request));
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
    void core
      .stop()
      .then(() => logFile.flush())
      .finally(() => app.quit());
  });
  app.on("window-all-closed", () => app.quit());
}

/** How the chosen core starts (`FDASH_DESKTOP_CORE`). */
function coreLauncher(): LaunchCore {
  const { env, platform, execPath } = process;
  const choice = chooseCore({ env, packaged: app.isPackaged, appDir, platform });
  if (choice.kind === "node") return launchUtilityCore;
  return nativeCoreLauncher({
    executable: choice.executable,
    homeDir: homedir(),
    node: execPath,
    env,
    onProblem: (problem) => log.error("The link to the fdash core ended", { problem }),
  });
}

/** The core's version: the release build's (`FDASH_VERSION`, or the packaged root package.json), else `dev`. */
async function coreVersion(): Promise<string> {
  if (process.env.FDASH_VERSION !== undefined) return process.env.FDASH_VERSION;
  if (!app.isPackaged) return "dev";
  const manifest = JSON.parse(await readFile(join(appDir, "package.json"), "utf8")) as { version?: unknown };
  return typeof manifest.version === "string" ? manifest.version : "dev";
}

let failing = false;

/**
 * Tells the user that the app cannot run, with the core's latest errors and the log file's path,
 * and offers to open the log folder; then quits. The log is flushed first so the file is complete.
 */
function fail(message: string): void {
  if (failing) return;
  failing = true;
  log.error("fdash cannot start", { reason: message });
  const detail = failureDetail({ message, logFile: logFile.path, errorLines: log.coreErrors() });
  void logFile
    .flush()
    .then(async () => {
      // A message box needs the app to be ready; before that only the plain error box works.
      if (!app.isReady()) {
        dialog.showErrorBox("fdash cannot start", `${message}\n\n${detail}`);
        return;
      }
      const { response } = await dialog.showMessageBox({
        type: "error",
        title: "fdash cannot start",
        message,
        detail,
        buttons: ["Open log folder", "Quit"],
        defaultId: 0,
        cancelId: 1,
        noLink: true,
      });
      if (response === 0) await shell.openPath(logFile.dir);
    })
    .finally(() => app.exit(1));
}
