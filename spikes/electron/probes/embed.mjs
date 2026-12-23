// Questions 1 and 2 of the spike: the built fdash server inside Electron, either in the main
// process (`--mode=in-process`, the server's main.ts imported) or as a forked child
// (`--mode=child`, ELECTRON_RUN_AS_NODE), the built web UI loaded from it over HTTP on localhost.
// Measures the time from the Electron process start (SPIKE_T0, set by measure.mjs) to a listing
// of 10,000 entries shown in the UI, and reports the processes' memory. With `--transport` it
// also compares fetching that listing over HTTP with a round trip over Electron IPC.
// Started by measure.mjs, which prepares the folder and the configuration.
import { fork } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { app, BrowserWindow, ipcMain } from "electron";
import { processTree } from "./proc-memory.mjs";

const t0 = Number(process.env.SPIKE_T0 ?? Date.now());
const mode = process.argv.find((arg) => arg.startsWith("--mode="))?.slice(7) ?? "child";
const transport = process.argv.includes("--transport");
const port = 18088;
const origin = `http://127.0.0.1:${port}`;
const folder = process.env.SPIKE_FOLDER ?? "/media/listing-10000";
const serverEnv = {
  NODE_ENV: "production",
  FDASH_CONFIG: process.env.SPIKE_CONFIG,
  FDASH_ROOTS: process.env.SPIKE_ROOTS,
  FDASH_HOST: "127.0.0.1",
  FDASH_PORT: String(port),
  FDASH_LOG_LEVEL: "warn",
  FDASH_WEB_DIR: process.env.SPIKE_WEB_DIR,
};

async function waitFor(check, timeoutMs = 30_000, everyMs = 10) {
  const started = Date.now();
  for (;;) {
    if (await check().catch(() => false)) return;
    if (Date.now() - started > timeoutMs) throw new Error("timeout");
    await sleep(everyMs);
  }
}

const LISTING_SHOWN = `Array.from(document.querySelectorAll('[role="option"]')).some((o) => o.textContent.includes("file-"))`;

async function transportBench(win) {
  // The same 10,000-entry listing three ways, measured in the renderer:
  //   api:  GET /api/v1/fs/list over HTTP (the core's work plus HTTP and JSON parsing);
  //   http: the same body as a static file over HTTP (transport and parsing only);
  //   ipc:  the parsed body over Electron IPC (transport and structured clone only), which is
  //         what an IpcCoreClient gets from CoreApi.handle, minus the core's own work;
  //   ipcText: the JSON text over IPC, parsed in the renderer.
  const api = `${origin}/api/v1/fs/list?path=${encodeURIComponent(folder)}`;
  const text = await (await fetch(api)).text();
  await writeFile(join(process.env.SPIKE_WEB_DIR, "bench-list.json"), text);
  const body = JSON.parse(text);
  ipcMain.handle("spike:list", () => body);
  ipcMain.handle("spike:list-text", () => text);
  const result = await win.webContents.executeJavaScript(`(async () => {
    const median = (xs) => xs.sort((a, b) => a - b)[Math.floor(xs.length / 2)];
    const time = async (fn) => { const t = performance.now(); const r = await fn(); return [performance.now() - t, r]; };
    const api = [], http = [], ipc = [], ipcText = [];
    for (let i = 0; i < 15; i += 1) {
      api.push((await time(async () => (await fetch(${JSON.stringify(api)}, { cache: "no-store" })).json()))[0]);
      http.push((await time(async () => (await fetch("${origin}/bench-list.json", { cache: "no-store" })).json()))[0]);
      const [ms, k] = await time(() => window.spikeIpc());
      ipc.push(ms);
      if (k.entries.length !== ${body.entries.length}) throw new Error("different answers");
      ipcText.push((await time(async () => JSON.parse(await window.spikeIpcText())))[0]);
    }
    return { apiMedianMs: median(api), staticHttpMedianMs: median(http), ipcMedianMs: median(ipc), ipcJsonTextMedianMs: median(ipcText) };
  })()`);
  return { entries: body.entries.length, bodyBytes: text.length, ...result };
}

app.whenReady().then(async () => {
  const result = { mode, startedToReadyMs: Date.now() - t0 };
  let child;
  try {
    if (mode === "in-process") {
      Object.assign(process.env, serverEnv);
      await import(pathToFileURL(process.env.SPIKE_SERVER_MAIN).href);
    } else {
      child = fork(process.env.SPIKE_SERVER_MAIN, [], {
        env: { ...serverEnv, PATH: process.env.PATH },
        stdio: "inherit",
      });
    }
    await waitFor(async () => (await fetch(`${origin}/api/v1/health`)).ok, 30_000, 5);
    result.healthMs = Date.now() - t0;
    const win = new BrowserWindow({
      width: 1280,
      height: 800,
      webPreferences: { preload: process.env.SPIKE_BENCH_PRELOAD, sandbox: true, contextIsolation: true },
    });
    await win.loadURL(`${origin}/?path=${encodeURIComponent(folder)}`);
    await waitFor(() => win.webContents.executeJavaScript(LISTING_SHOWN));
    result.firstListingMs = Date.now() - t0;
    if (transport) result.transport = await transportBench(win);
    await sleep(3000);
    result.memory = await processTree(process.pid);
    result.appMetrics = app.getAppMetrics().map((m) => ({
      type: m.type,
      serviceName: m.serviceName ?? null,
      workingSetMb: Math.round(m.memory.workingSetSize / 1024),
      privateMb: m.memory.privateBytes === undefined ? null : Math.round(m.memory.privateBytes / 1024),
    }));
  } catch (error) {
    result.error = String(error?.stack ?? error);
  }
  console.log(`SPIKE_RESULT ${JSON.stringify(result)}`);
  if (child) {
    child.kill("SIGTERM");
    await new Promise((done) => child.once("exit", done));
  }
  app.exit(0);
});
