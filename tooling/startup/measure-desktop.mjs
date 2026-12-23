// Desktop app measurement (docs/progress/m6-performance.md "Desktop", docs/testing.md "Desktop
// app"): starts the desktop app several times on the current display (`xvfb-run -a` on a server),
// each time with a fresh data folder, and reports the medians of
//   - first window: from spawning Electron to its first window;
//   - roots: from spawning to the roots list shown (the core started, the page talks to it);
//   - first listing: from spawning to the first rows of a 10,000-entry folder shown, opened through
//     the path bar right after the roots list;
// and the memory of every process of the app (Electron's processes, the core's utility process,
// plugin hosts) 3 s after the listing: PSS (shared pages split between processes, so the sum is
// not double counted) and RSS, from /proc (Linux only), as the Electron spike measured them.
//
// Needs `pnpm build`. FDASH_DESKTOP_EXECUTABLE measures a packaged app instead of the repository's.
// Usage: xvfb-run -a node tooling/startup/measure-desktop.mjs [runs]
import { readdir, readFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { expect } from "@playwright/test";
import { launchDesktopApp, listingFile, prepareDesktopTree } from "../../e2e/fixtures/desktop-app.ts";
import { FdashApp } from "../../e2e/pages/fdash-app.ts";

const runs = Number(process.argv[2] ?? 5);

async function read(path) {
  return readFile(path, "utf8").catch(() => "");
}

const kib = (text, name) => Number(new RegExp(`^${name}:\\s+(\\d+) kB`, "m").exec(text)?.[1] ?? 0);

/** Every process below `rootPid` (itself included): its kind, RSS and PSS in MiB. */
async function processTree(rootPid) {
  const parents = new Map();
  for (const name of await readdir("/proc")) {
    if (!/^\d+$/.test(name)) continue;
    const stat = await read(`/proc/${name}/stat`);
    const close = stat.lastIndexOf(")");
    if (close >= 0) parents.set(Number(name), Number(stat.slice(close + 2).split(" ")[1]));
  }
  const inTree = (pid) => {
    for (let p = pid; p > 1; p = parents.get(p) ?? 0) if (p === rootPid) return true;
    return false;
  };
  const processes = [];
  for (const pid of parents.keys()) {
    if (!inTree(pid)) continue;
    const rollup = await read(`/proc/${pid}/smaps_rollup`);
    const cmdline = (await read(`/proc/${pid}/cmdline`)).replaceAll("\0", " ");
    const type = /--type=([\w-]+)/.exec(cmdline)?.[1];
    const utility = /--utility-sub-type=([\w.-]+)/.exec(cmdline)?.[1];
    const script = /\S+\.(?:m?js|cjs)\b/.exec(cmdline)?.[0];
    const kind = type
      ? utility
        ? `${type}:${utility}`
        : type
      : script
        ? script.split("/").slice(-3).join("/")
        : cmdline.split(" ")[0].split("/").at(-1);
    processes.push({
      pid,
      kind,
      rssMb: Math.round(kib(rollup, "Rss") / 1024),
      pssMb: Math.round(kib(rollup, "Pss") / 1024),
    });
  }
  const sum = (key) => processes.reduce((total, p) => total + p[key], 0);
  return { processes, totalPssMb: sum("pssMb"), totalRssMb: sum("rssMb") };
}

async function measureOnce() {
  const { dataDir } = prepareDesktopTree();
  const started = performance.now();
  const { app: electron, page } = await launchDesktopApp(dataDir, process.env.FDASH_DESKTOP_EXECUTABLE);
  try {
    const firstWindowMs = performance.now() - started;
    const app = new FdashApp(page);
    await expect(app.left.row("big")).toBeVisible({ timeout: 60_000 });
    const rootsMs = performance.now() - started;
    await app.left.goTo("/big");
    await expect(app.left.row(listingFile(0))).toBeVisible({ timeout: 60_000 });
    const firstListingMs = performance.now() - started;
    await sleep(3000);
    const memory = await processTree(electron.process().pid);
    return { firstWindowMs, rootsMs, firstListingMs, memory };
  } finally {
    await electron.close();
  }
}

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
};

const results = [];
for (let run = 0; run < runs; run += 1) results.push(await measureOnce());
const round = (value) => Math.round(value);
const summary = {
  runs,
  firstWindowMs: round(median(results.map((r) => r.firstWindowMs))),
  rootsMs: round(median(results.map((r) => r.rootsMs))),
  firstListingMs: round(median(results.map((r) => r.firstListingMs))),
  firstListingRunsMs: results.map((r) => round(r.firstListingMs)),
  totalPssMb: median(results.map((r) => r.memory.totalPssMb)),
  totalRssMb: median(results.map((r) => r.memory.totalRssMb)),
  lastRunProcesses: results.at(-1)?.memory.processes,
};
console.log(JSON.stringify(summary, null, 2));
