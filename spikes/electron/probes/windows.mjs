// Questions 3, 4 and 5 of the spike (ADR-0038 section 4, ADR-0028):
//   3. a plugin page in a WebContentsView moves between BrowserWindows without a reload;
//   4. tear-off by dragging a tab out of the window, attach back by dragging onto the tab strip,
//      with real X pointer events (XTEST) under Xvfb;
//   5. a window-controls-overlay title bar (`titleBarOverlay`) with the tabs in the header.
//
// Run (see README): xvfb-run -a -s "-screen 0 1920x1080x24" ../node_modules/.bin/electron \
//   --no-sandbox windows.mjs [plugin page URL]
// Writes results/windows.json and screenshots of the X screen to results/.
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, ipcMain, Menu, nativeImage, screen, WebContentsView } from "electron";
import { connectX } from "./x-input.mjs";

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const shellPage = here("../pages/shell.html");
const pageUrl =
  process.argv.find((arg) => /^https?:\/\//.test(arg)) ?? `file://${here("../pages/plugin-page.html")}`;
const TITLE_BAR = 36;
const DETACHED_BAR = 28;
const results = { pageUrl, steps: [] };
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const log = (step, data) => {
  results.steps.push({ step, ...data });
  console.error(step, JSON.stringify(data));
};

/** Waits for the next IPC message on a channel from a given window's shell page. */
function nextFrom(win, channel, timeoutMs = 10_000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ipcMain.off(channel, listener);
      reject(new Error(`timeout waiting for ${channel}`));
    }, timeoutMs);
    const listener = (event, data) => {
      if (event.sender !== win.webContents) return;
      clearTimeout(timer);
      ipcMain.off(channel, listener);
      resolve(data);
    };
    ipcMain.on(channel, listener);
  });
}

async function shellWindow(options, mode) {
  const win = new BrowserWindow({
    show: true,
    backgroundColor: "#20242c",
    webPreferences: { preload: here("../pages/shell-preload.cjs"), sandbox: true, contextIsolation: true },
    ...options,
  });
  const ready = nextFrom(win, "shell:ready");
  await win.loadFile(shellPage, { query: { mode } });
  return { win, geometry: await ready };
}

async function report(win) {
  const answer = nextFrom(win, "shell:report");
  win.webContents.send("shell:query");
  return answer;
}

/** The plugin page's state: proves (or disproves) that the document survived. */
const STATE_PROBE = `(() => {
  const s = window.__spike;
  return {
    timeOrigin: performance.timeOrigin,
    navigations: performance.getEntriesByType("navigation").length,
    counter: s?.counter ?? null,
    frames: s?.frames ?? null,
    stampedAt: s?.stampedAt ?? null,
    typed: document.querySelector("textarea, input")?.value ?? null,
    activeElement: document.activeElement?.tagName ?? null,
    hasFocus: document.hasFocus(),
    visibility: document.visibilityState,
    inner: { width: innerWidth, height: innerHeight },
    devicePixelRatio,
  };
})()`;

const STAMP = `(() => {
  window.__spike = { counter: 0, frames: 0, stampedAt: Date.now() };
  setInterval(() => { window.__spike.counter += 1; }, 10);
  const tick = () => { window.__spike.frames += 1; requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  let field = document.querySelector("textarea, input");
  if (!field) { field = document.createElement("textarea"); document.body.append(field); }
  field.value = "typed before the move";
  field.focus();
  return true;
})()`;

function viewEvents(view) {
  const counts = { startLoading: 0, finishLoad: 0, domReady: 0, crashed: 0, destroyed: 0, resizes: [] };
  const wc = view.webContents;
  wc.on("did-start-loading", () => counts.startLoading++);
  wc.on("did-finish-load", () => counts.finishLoad++);
  wc.on("dom-ready", () => counts.domReady++);
  wc.on("render-process-gone", () => counts.crashed++);
  wc.on("destroyed", () => counts.destroyed++);
  return counts;
}

function place(view, win, top) {
  const [width, height] = win.getContentSize();
  view.setBounds({ x: 0, y: top, width, height: height - top });
}

/** Moves a live view from one window to another; returns how long until the page saw its new size. */
async function moveView(view, from, to, top) {
  const started = performance.now();
  const resized = new Promise((done) => {
    const listener = (event, size) => {
      if (event.sender !== view.webContents) return;
      ipcMain.off("view:resize", listener);
      done(size);
    };
    ipcMain.on("view:resize", listener);
    setTimeout(() => done(null), 2000);
  });
  from.contentView.removeChildView(view);
  to.contentView.addChildView(view);
  place(view, to, top);
  const size = await resized;
  return { ms: Math.round(performance.now() - started), pageSawSize: size };
}

async function state(view) {
  return view.webContents.executeJavaScript(STATE_PROBE);
}

async function screenshot(x, name) {
  const image = await x.screenshot();
  const png = nativeImage.createFromBitmap(image.data, { width: image.width, height: image.height }).toPNG();
  writeFileSync(here(`../results/${name}.png`), png);
}

async function main() {
  const x = await connectX();
  const frameMessages = [];
  ipcMain.on("view:frame-message", (_event, data) => frameMessages.push(data?.type ?? typeof data));

  // Q5: the main window with the tabs in the title bar.
  const { win: main, geometry: mainGeometry } = await shellWindow(
    {
      x: 0,
      y: 0,
      width: 900,
      height: 600,
      titleBarStyle: "hidden",
      titleBarOverlay: { color: "#20242c", symbolColor: "#ffffff", height: TITLE_BAR },
    },
    "main",
  );
  log("q5.titleBarOverlay", {
    geometry: mainGeometry,
    bounds: main.getBounds(),
    content: main.getContentBounds(),
  });

  // Q3: the plugin page in a WebContentsView under the title bar.
  const view = new WebContentsView({
    webPreferences: { preload: here("../pages/view-preload.cjs"), sandbox: true, contextIsolation: true },
  });
  const events = viewEvents(view);
  main.contentView.addChildView(view);
  place(view, main, TITLE_BAR);
  const loadStarted = performance.now();
  await view.webContents.loadURL(pageUrl);
  log("q3.loaded", {
    ms: Math.round(performance.now() - loadStarted),
    pid: view.webContents.getOSProcessId(),
  });
  await view.webContents.executeJavaScript(STAMP);
  view.webContents.focus();
  await sleep(300);
  const before = await state(view);
  log("q3.before", { state: before, focused: view.webContents.isFocused(), events: { ...events } });
  await screenshot(x, "1-main-window");

  // Q3: programmatic move into a second window (as "Detach" from the tab menu would do).
  const { win: second } = await shellWindow({ x: 950, y: 120, width: 700, height: 520 }, "detached");
  view.webContents.openDevTools({ mode: "detach" });
  await sleep(1500);
  const devtoolsBefore = view.webContents.isDevToolsOpened();
  const pidBefore = view.webContents.getOSProcessId();
  const moved = await moveView(view, main, second, DETACHED_BAR);
  await sleep(300);
  const after = await state(view);
  log("q3.afterMove", {
    move: moved,
    state: after,
    sameDocument: after.timeOrigin === before.timeOrigin && after.stampedAt === before.stampedAt,
    counterAdvanced: after.counter - before.counter,
    framesAdvanced: after.frames - before.frames,
    samePid: view.webContents.getOSProcessId() === pidBefore,
    focusedWebContents: view.webContents.isFocused(),
    devtoolsBefore,
    devtoolsAfter: view.webContents.isDevToolsOpened(),
    secondWindowFocused: second.isFocused(),
    viewBounds: view.getBounds(),
    events: { ...events },
  });
  const painted = await view.webContents.capturePage();
  log("q3.paintsInNewWindow", { captured: painted.getSize(), empty: painted.isEmpty() });
  view.webContents.closeDevTools();
  view.webContents.focus();
  await sleep(200);
  log("q3.refocus", { focusedWebContents: view.webContents.isFocused(), state: await state(view) });
  await screenshot(x, "2-moved-to-second-window");

  // Back to the main window (as "Attach back" from the menu would do).
  const back = await moveView(view, second, main, TITLE_BAR);
  second.destroy();
  await sleep(300);
  const home = await state(view);
  log("q3.backHome", {
    move: back,
    sameDocument: home.timeOrigin === before.timeOrigin,
    counterAdvanced: home.counter - after.counter,
    viewAliveAfterSecondWindowDestroyed: !view.webContents.isDestroyed(),
    events: { ...events },
  });

  // What closing a window does to a view still inside it.
  {
    const { win: doomed } = await shellWindow({ x: 1000, y: 600, width: 400, height: 300 }, "detached");
    const orphan = new WebContentsView();
    doomed.contentView.addChildView(orphan);
    await orphan.webContents.loadURL(`file://${here("../pages/plugin-page.html")}`);
    doomed.close();
    await sleep(500);
    log("q3.closeWindowWithView", {
      windowDestroyed: doomed.isDestroyed(),
      viewWebContentsDestroyed: orphan.webContents.isDestroyed(),
    });
    if (!orphan.webContents.isDestroyed()) orphan.webContents.close();
  }

  // Q4: tear-off by a real drag (XTEST button press, motion, release).
  const mainReport = await report(main);
  const content = main.getContentBounds();
  const tabPoint = { x: content.x + mainReport.strip.x + 30, y: content.y + mainReport.strip.y + 12 };
  const samples = [];
  let polling;
  const startPolling = () => {
    polling = setInterval(() => {
      const point = screen.getCursorScreenPoint();
      const b = main.getBounds();
      const outside = point.x < b.x || point.y < b.y || point.x >= b.x + b.width || point.y >= b.y + b.height;
      samples.push({ ...point, outside });
    }, 16);
  };
  ipcMain.once("shell:drag-start", startPolling);
  const dragEnd = nextFrom(main, "shell:drag-end");
  const target = { x: 1300, y: 300 };
  await x.drag(tabPoint, target, { steps: 30, stepMs: 16 });
  const released = await dragEnd.catch((error) => ({ error: error.message }));
  clearInterval(polling);
  const tornAt = performance.now();
  const cursorAtRelease = screen.getCursorScreenPoint();
  const outsideMain =
    !main.getBounds().width || cursorAtRelease.x >= main.getBounds().x + main.getBounds().width;
  let torn;
  if (outsideMain) {
    // Create the window at the drop point, the tab's bar under the pointer, then move the live view.
    const requested = { x: cursorAtRelease.x - 40, y: cursorAtRelease.y - 10, width: 700, height: 520 };
    torn = (await shellWindow(requested, "detached")).win;
    const move = await moveView(view, main, torn, DETACHED_BAR);
    log("q4.tearOff", {
      requested,
      actual: torn.getBounds(),
      dropToShownMs: Math.round(performance.now() - tornAt),
      move,
    });
  }
  log("q4.dragOut", {
    tabPoint,
    target,
    rendererRelease: released,
    cursorAtRelease,
    polledSamples: samples.length,
    polledOutside: samples.filter((s) => s.outside).length,
    lastPolled: samples.at(-1),
  });
  await sleep(300);
  await screenshot(x, "3-torn-off");

  // Q4: attach back by dragging the detached window's bar onto the main window's tab strip.
  if (torn) {
    const tornReport = await report(torn);
    const tornContent = torn.getContentBounds();
    const barPoint = {
      x: tornContent.x + tornReport.strip.x + 30,
      y: tornContent.y + tornReport.strip.y + 10,
    };
    const stripScreen = {
      x: content.x + mainReport.strip.x,
      y: content.y + mainReport.strip.y,
      width: mainReport.strip.width + 200,
      height: mainReport.strip.height,
    };
    const dropPoint = { x: stripScreen.x + mainReport.strip.width + 20, y: stripScreen.y + 10 };
    const hoverShown = [];
    const hoverListener = (event, data) => {
      if (event.sender === main.webContents) hoverShown.push(data.over);
    };
    ipcMain.on("shell:hover-shown", hoverListener);
    const overStrip = (p) =>
      p.x >= stripScreen.x &&
      p.x < stripScreen.x + stripScreen.width &&
      p.y >= stripScreen.y &&
      p.y < stripScreen.y + stripScreen.height;
    let wasOver = false;
    ipcMain.once("shell:drag-start", () => {
      polling = setInterval(() => {
        const over = overStrip(screen.getCursorScreenPoint());
        if (over !== wasOver) main.webContents.send("shell:hover", { over });
        wasOver = over;
      }, 16);
    });
    const attachEnd = nextFrom(torn, "shell:drag-end");
    await x.drag(barPoint, dropPoint, { steps: 30, stepMs: 16 });
    const attachRelease = await attachEnd.catch((error) => ({ error: error.message }));
    clearInterval(polling);
    await sleep(100);
    const releasePoint = screen.getCursorScreenPoint();
    const hit = overStrip(releasePoint);
    let attach;
    if (hit) {
      attach = await moveView(view, torn, main, TITLE_BAR);
      torn.destroy();
    }
    const mainAfter = await report(main);
    log("q4.attachBack", {
      barPoint,
      dropPoint,
      stripScreen,
      rendererRelease: attachRelease,
      releasePoint,
      hitStrip: hit,
      insertionMarkerUpdatesInMain: hoverShown,
      mainWindowPointerMovesDuringForeignDrag: mainAfter.foreignMoves,
      attach,
    });
  }
  const final = await state(view);
  log("final", {
    sameDocumentAsFirstLoad: final.timeOrigin === before.timeOrigin,
    counterTotal: final.counter,
    events: { ...events },
    frameMessages,
  });
  await screenshot(x, "4-attached-back");
  x.close();
}

app.commandLine.appendSwitch("force-device-scale-factor", "1");
// fdash draws its own menus; no default application menu bar in detached windows.
Menu.setApplicationMenu(null);
app.whenReady().then(async () => {
  try {
    await main();
  } catch (error) {
    results.error = String(error?.stack ?? error);
    console.error(error);
  }
  writeFileSync(here("../results/windows.json"), `${JSON.stringify(results, null, 2)}\n`);
  app.exit(0);
});
