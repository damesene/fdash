// Compares two packaged desktop apps, one per core, on this machine (docs/progress/rust-desktop.md "Measurement"):
// the apps alternate, every run has a fresh data folder, and the medians come with the lowest and highest value.
// One run of an app:
//   - window, roots, first listing: from spawning Electron to its window, to the list of roots, and to the first
//     rows of a folder of 10,000 files, opened as soon as the roots are there;
//   - memory at rest, 5 s after that;
//   - listing: from opening a folder of 100,000 files to its first rows, and to its last row after the key End;
//   - the processor time of Electron's main process for that, and the memory 5 s after it;
//   - thumbnails: from opening a folder of 20 new photos until all have their thumbnail;
//   - copy: from confirming the copy of a folder of 2,000 small files until all have their final name.
// Memory is split into the core with everything it started and the rest, which is Electron. It is the private
// memory on Windows and PSS on Linux.
//
// Both apps must read `fdash.toml` (newer than desktop-v0.3.0). Needs `pnpm build` for the page objects. The first run of each app only warms the machine up.
// Usage: node tooling/startup/compare-desktop.mjs <folder for data> <runs> <name>=<executable> <name>=<executable>
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { corePids, launchDesktopApp, listingFile } from "../../e2e/fixtures/desktop-app.ts";
import { processTree } from "../../e2e/fixtures/desktop-processes.ts";
import { writePhotos } from "../../e2e/fixtures/media-files.ts";
import { FdashApp } from "../../e2e/pages/fdash-app.ts";

const [folder, runs, ...named] = process.argv.slice(2);
if (named.length !== 2) {
  console.error("Usage: compare-desktop.mjs <folder> <runs> <name>=<executable> <name>=<executable>");
  process.exit(2);
}
const apps = named.map((entry) => {
  const at = entry.indexOf("=");
  return { name: entry.slice(0, at), executable: resolve(entry.slice(at + 1)) };
});
const SETTLE_MS = 5000;
const PHOTOS = 20;
const SMALL_FILES = 2000;
const base = resolve(folder);
const work = join(base, "work");
const target = join(work, "target");

/** Not the names of the other folder: a row with one shows that this folder is drawn. */
const hugeFile = (n) => `huge-${String(n).padStart(5, "0")}.txt`;

/** The files every run reads; made once. */
function prepareTree() {
  if (existsSync(join(base, "complete"))) return;
  for (const [name, count, fileName] of [
    ["big", 10_000, listingFile],
    ["huge", 100_000, hugeFile],
  ]) {
    mkdirSync(join(base, name), { recursive: true });
    for (let n = 0; n < count; n += 1) writeFileSync(join(base, name, fileName(n)), "");
  }
  mkdirSync(join(work, "small"), { recursive: true });
  for (let n = 0; n < SMALL_FILES; n += 1)
    writeFileSync(join(work, "small", listingFile(n)), "x".repeat(4096));
  writePhotos(join(work, "photos"), PHOTOS);
  writeFileSync(join(base, "complete"), "");
}

function prepareData() {
  const dataDir = join(base, "data");
  rmSync(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  rmSync(target, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  mkdirSync(target, { recursive: true });
  mkdirSync(join(dataDir, "core"), { recursive: true });
  const roots = ["big", "huge", "work"].map(
    (name) => `  { id = "${name}", path = ${JSON.stringify(join(base, name))} },`,
  );
  writeFileSync(
    join(dataDir, "core", "fdash.toml"),
    ["version = 1", "roots = [", ...roots, "]", ""].join("\n"),
  );
  return dataDir;
}

/** Bytes that belong to each process alone (Windows), or its share of what it uses (Linux). */
function memoryOf(pids) {
  if (process.platform === "win32") {
    const query =
      'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.PrivatePageCount)" }';
    const list = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", query], {
      encoding: "utf8",
      windowsHide: true,
    });
    const all = new Map(list.split(/\r?\n/).map((line) => line.split(" ").map(Number)));
    return pids.map((pid) => all.get(pid) ?? 0);
  }
  return pids.map((pid) => {
    const text = existsSync(`/proc/${pid}`) ? readFileSync(`/proc/${pid}/smaps_rollup`, "utf8") : "";
    return Number(/^Pss:\s+(\d+)/m.exec(text)?.[1] ?? 0) * 1024;
  });
}

function memory(mainPid, corePid) {
  const all = processTree(mainPid);
  const core = processTree(corePid);
  const bytes = new Map(memoryOf(all).map((value, index) => [all[index], value]));
  const sum = (pids) => pids.reduce((total, pid) => total + (bytes.get(pid) ?? 0), 0) / 1e6;
  return {
    core: sum(core),
    coreItself: sum([corePid]),
    coreProcesses: core.length,
    electron: sum(all.filter((pid) => !core.includes(pid))),
    main: sum([mainPid]),
    total: sum(all),
  };
}

async function measure(executable) {
  const dataDir = prepareData();
  const result = {};
  const started = performance.now();
  const { app: electron, page } = await launchDesktopApp(dataDir, executable);
  try {
    const app = new FdashApp(page);
    const since = (from) => performance.now() - from;
    // `waitFor` looks at every frame of the page; `expect` would look only every 100 ms and later.
    const shown = (name, timeout = 60_000) => app.left.row(name).waitFor({ state: "visible", timeout });
    result.windowMs = since(started);
    await shown("big");
    result.rootsMs = since(started);
    await app.left.goTo("/big");
    await shown(listingFile(0));
    result.firstListingMs = since(started);
    const mainPid = await electron.evaluate(() => process.pid);
    const [corePid] = corePids(dataDir);
    const cpu = () =>
      electron.evaluate(() => process.cpuUsage()).then(({ user, system }) => (user + system) / 1000);
    await sleep(SETTLE_MS);
    result.rest = memory(mainPid, corePid);

    const cpuBefore = await cpu();
    let from = performance.now();
    await app.left.goTo("/huge");
    await shown(hugeFile(0));
    result.hugeFirstMs = since(from);
    await app.press("End");
    await shown(hugeFile(99_999));
    result.hugeLastMs = since(from);
    result.hugeMainCpuMs = (await cpu()) - cpuBefore;
    await sleep(SETTLE_MS);
    result.afterHuge = memory(mainPid, corePid);

    from = performance.now();
    await app.left.goTo("/work/photos");
    await page.waitForFunction(
      (count) =>
        document.querySelectorAll('[data-testid="row-thumbnail"][data-state="loaded"]').length >= count,
      PHOTOS,
      { timeout: 60_000 },
    );
    result.thumbnailsMs = since(from);

    await app.right.goTo("/work/target");
    await app.right.expectFolder("target");
    await app.left.goTo("/work");
    await app.left.expectFolder("work");
    await app.left.click("small");
    await app.press("F5");
    await app.fileDialog.expectOpen("Copy");
    from = performance.now();
    await app.fileDialog.confirm("Copy");
    const copied = () => {
      const files = existsSync(join(target, "small")) ? readdirSync(join(target, "small")) : [];
      return files.filter((name) => name.startsWith("file-")).length;
    };
    while (copied() < SMALL_FILES) {
      if (since(from) > 120_000) throw new Error(`Only ${copied()} files were copied`);
      await sleep(20);
    }
    result.copyMs = since(from);
  } finally {
    await electron.close();
  }
  return result;
}

const flat = (value, prefix = "") =>
  Object.entries(value).flatMap(([key, inner]) =>
    typeof inner === "number" ? [[prefix + key, inner]] : flat(inner, `${prefix}${key}.`),
  );

prepareTree();
const results = new Map(apps.map(({ name }) => [name, []]));
for (let run = 0; run <= Number(runs); run += 1) {
  // Each goes first in every second run.
  for (const { name, executable } of run % 2 === 0 ? apps : apps.toReversed()) {
    const values = Object.fromEntries(flat(await measure(executable)));
    if (run > 0) results.get(name).push(values);
    console.log(JSON.stringify({ run, name, ...values }));
  }
}
for (const [name, all] of results) {
  if (all.length === 0) continue;
  for (const key of Object.keys(all[0])) {
    const sorted = all.map((values) => values[key]).sort((a, b) => a - b);
    const middle =
      (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.ceil((sorted.length - 1) / 2)]) / 2;
    const [median, low, high] = [middle, sorted[0], sorted.at(-1)].map((value) => value.toFixed(1));
    console.log(`${name}\t${key}\t${median}\t${low}\t${high}`);
  }
}
