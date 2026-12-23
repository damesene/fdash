// Questions 1 and 2: starts each variant several times on a private Xvfb display and reports the
// medians of the time to health and to the first listing of 10,000 entries shown in the UI, and
// the memory of all processes once the listing shows.
//   electron, server in the main process  (embed.mjs --mode=in-process)
//   electron, server as a forked child    (embed.mjs --mode=child)
//   browser build: the Node server plus Playwright's Chromium (headed, same Xvfb)
// Needs a built repository (`pnpm build`: apps/server/dist, apps/web/dist, plugins). Port 18088.
// Usage (from spikes/electron): node probes/measure.mjs [runs] > results/startup-memory.json
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { processTree } from "./proc-memory.mjs";

const here = fileURLToPath(new URL(".", import.meta.url));
const repo = resolve(here, "../../..");
const runs = Number(process.argv[2] ?? 5);
const work = join(repo, ".test-tmp/electron-spike");
const media = join(work, "media");
const ENTRIES = 10_000;
const electron = join(here, "../node_modules/electron/dist/electron");
const display = ":87";
const origin = "http://127.0.0.1:18088";
const folder = "/media/listing-10000";

function prepareFolder() {
  const dir = join(media, "listing-10000");
  if (existsSync(dir) && readdirSync(dir).length === ENTRIES) return;
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  for (let i = 0; i < ENTRIES; i += 1) writeFileSync(join(dir, `file-${i}.txt`), "");
}

function freshConfig(run) {
  const dir = join(work, `config-${run}`);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  return join(dir, "fdash.yaml");
}

const env = (run) => ({
  ...process.env,
  DISPLAY: display,
  SPIKE_CONFIG: freshConfig(run),
  SPIKE_ROOTS: `media=${media}:ro`,
  // A copy of the web build, so the transport comparison can drop a static JSON file next to it.
  SPIKE_WEB_DIR: join(work, "web"),
  SPIKE_SERVER_MAIN: join(repo, "apps/server/dist/main.js"),
  SPIKE_BENCH_PRELOAD: join(here, "../pages/bench-preload.cjs"),
  SPIKE_FOLDER: folder,
});

async function electronRun(mode, run, transport) {
  const args = [
    "--no-sandbox",
    join(here, "embed.mjs"),
    `--mode=${mode}`,
    ...(transport ? ["--transport"] : []),
  ];
  const proc = spawn(electron, args, {
    env: { ...env(run), SPIKE_T0: String(Date.now()) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let out = "";
  proc.stdout.on("data", (chunk) => (out += chunk));
  proc.stderr.resume(); // Chromium chatter; the result comes on stdout.
  await new Promise((done) => proc.once("exit", done));
  const line = out.split("\n").find((l) => l.startsWith("SPIKE_RESULT "));
  return line ? JSON.parse(line.slice(13)) : { error: out.slice(-500) };
}

async function browserRun(run) {
  const require = createRequire(join(repo, "package.json"));
  const { chromium } = require("@playwright/test");
  const t0 = Date.now();
  const e = env(run);
  const server = spawn(process.execPath, [e.SPIKE_SERVER_MAIN], {
    env: {
      ...process.env,
      NODE_ENV: "production",
      FDASH_CONFIG: e.SPIKE_CONFIG,
      FDASH_ROOTS: e.SPIKE_ROOTS,
      FDASH_HOST: "127.0.0.1",
      FDASH_PORT: "18088",
      FDASH_LOG_LEVEL: "warn",
      FDASH_WEB_DIR: e.SPIKE_WEB_DIR,
    },
    stdio: "ignore",
  });
  const result = { mode: "browser" };
  let browser;
  try {
    for (;;) {
      const ok = await fetch(`${origin}/api/v1/health`)
        .then((r) => r.ok)
        .catch(() => false);
      if (ok) break;
      await sleep(5);
    }
    result.healthMs = Date.now() - t0;
    // Playwright's own Chromium of the installed version (no browser download in the spike).
    browser = await chromium.launch({
      headless: false,
      executablePath: process.env.SPIKE_CHROMIUM,
      env: { ...process.env, DISPLAY: display },
    });
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await page.goto(`${origin}/?path=${encodeURIComponent(folder)}`);
    await page.locator('[role="option"]', { hasText: "file-" }).first().waitFor();
    result.firstListingMs = Date.now() - t0;
    await sleep(3000);
    // The server and the browser are both children of this script (Xvfb and the script itself
    // are left out).
    result.memory = await processTree(process.pid, { exclude: [process.pid, xvfb.pid] });
  } catch (error) {
    result.error = String(error?.stack ?? error);
  } finally {
    await browser?.close();
    server.kill("SIGTERM");
    await new Promise((done) => server.once("exit", done));
  }
  return result;
}

const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

prepareFolder();
rmSync(join(work, "web"), { recursive: true, force: true });
cpSync(join(repo, "apps/web/dist"), join(work, "web"), { recursive: true });
const xvfb = spawn("Xvfb", [display, "-screen", "0", "1920x1080x24", "-nolisten", "tcp"], {
  stdio: "ignore",
});
await sleep(500);
const all = { runs, samples: {}, summary: {} };
try {
  const variants = {
    "electron-in-process": (run) => electronRun("in-process", run, run === 0),
    "electron-child": (run) => electronRun("child", run, run === 0),
    browser: (run) => browserRun(run),
  };
  // Interleaved, so background load from other work hits every variant alike.
  for (let run = 0; run < runs; run += 1) {
    for (const [name, start] of Object.entries(variants)) {
      const sample = await start(run);
      all.samples[name] = [...(all.samples[name] ?? []), sample];
      console.error(
        name,
        run,
        sample.error ?? `${sample.healthMs} ${sample.firstListingMs} ${sample.memory?.totalPssMb}`,
      );
      await sleep(500);
    }
  }
  for (const [name, samples] of Object.entries(all.samples)) {
    const ok = samples.filter((s) => !s.error);
    all.summary[name] = {
      okRuns: ok.length,
      healthMedianMs: median(ok.map((s) => s.healthMs)),
      firstListingMedianMs: median(ok.map((s) => s.firstListingMs)),
      firstListingRunsMs: ok.map((s) => s.firstListingMs),
      totalRssMedianMb: median(ok.map((s) => s.memory.totalRssMb)),
      totalPssMedianMb: median(ok.map((s) => s.memory.totalPssMb)),
    };
  }
} finally {
  xvfb.kill();
  for (let run = 0; run < runs; run += 1)
    rmSync(join(work, `config-${run}`), { recursive: true, force: true });
}
console.log(JSON.stringify(all, null, 2));
