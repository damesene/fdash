// Startup measurement (brief 14 item 9: "Measure startup in CI from M6 onwards (time to first
// listing) so regressions are visible"; docs/testing.md "Startup measurement").
//
// Starts the built server (`apps/server/dist/main.js`, so run `tsc -b` first) several times, each
// time with a fresh configuration folder as on a first start, and measures:
//   - health: from spawning the process to the first `GET /api/v1/health` answering 200;
//   - first listing: from spawning to the first complete listing of a 10,000-entry folder;
//   - stop: from SIGTERM to the process exit (it must exit with code 0).
// It reports the median of each (robust against CI noise, like the timing tests), writes a table to
// the GitHub job summary when GITHUB_STEP_SUMMARY is set, and fails when a median exceeds its
// budget.
//
// Usage: node tooling/startup/measure-startup.mjs [runs]
import { spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join, resolve } from "node:path";

/**
 * Budgets for the medians, in milliseconds. Measured on the 3-core development machine on
 * 2026-12-21 (load average about 8 from other work): health 530 ms, first listing 750 ms, stop
 * 13 ms; one run right after a Docker build, with cold caches, took 1760 and 2510 ms. The budgets
 * allow about 3.5 times the usual medians, because CI runners differ and share their machine; a real
 * regression (startup doing a scan, activating plugins or migrating on every start, brief 14 item 9)
 * costs more. Never raise a budget to make a run pass without finding the cause.
 */
const BUDGET_MS = { health: 2000, firstListing: 2500, stop: 1000 };
const ENTRIES = 10_000;
const TIMEOUT_MS = 30_000;

const repo = resolve(".");
const runs = Number(process.argv[2] ?? 5);
const serverEntry = join(repo, "apps/server/dist/main.js");
const workDir = join(repo, ".test-tmp/startup");
const mediaDir = join(workDir, "media");
const folderName = `listing-${ENTRIES}`;

if (!existsSync(serverEntry)) {
  console.error(`${serverEntry} is missing: build first (pnpm run typecheck or pnpm build).`);
  process.exit(2);
}

/** The 10,000 empty files, built once and reused by later runs (like the timing tests' fixtures). */
function prepareFolder() {
  const folder = join(mediaDir, folderName);
  if (existsSync(folder) && readdirSync(folder).length === ENTRIES) return;
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  for (let index = 0; index < ENTRIES; index += 1) writeFileSync(join(folder, `file-${index}.txt`), "");
}

function freePort() {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => resolvePort(typeof address === "object" && address ? address.port : 0));
    });
  });
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

async function measureOnce(run) {
  const configDir = join(workDir, `config-${run}`);
  rmSync(configDir, { recursive: true, force: true });
  mkdirSync(configDir, { recursive: true });
  const port = await freePort();
  const base = `http://127.0.0.1:${port}/api/v1`;
  const webDir = join(repo, "apps/web/dist");
  const started = performance.now();
  const server = spawn(process.execPath, [serverEntry], {
    cwd: repo,
    stdio: ["ignore", "ignore", "pipe"],
    env: {
      ...process.env,
      NODE_ENV: "production",
      FDASH_CONFIG: join(configDir, "fdash.yaml"),
      FDASH_ROOTS: `media=${mediaDir}:ro`,
      FDASH_HOST: "127.0.0.1",
      FDASH_PORT: String(port),
      FDASH_LOG_LEVEL: "warn",
      ...(existsSync(webDir) ? { FDASH_WEB_DIR: webDir } : {}),
    },
  });
  let stderr = "";
  server.stderr.on("data", (chunk) => {
    stderr += chunk;
  });
  const exited = new Promise((done) => server.once("exit", (code, signal) => done({ code, signal })));
  try {
    let health;
    while (health === undefined) {
      if (server.exitCode !== null) throw new Error(`the server exited early:\n${stderr}`);
      if (performance.now() - started > TIMEOUT_MS) throw new Error("the server did not become healthy");
      const response = await fetch(`${base}/health`).catch(() => undefined);
      if (response?.ok) health = performance.now() - started;
      else await sleep(5);
    }
    const listing = await fetch(`${base}/fs/list?path=${encodeURIComponent(`/media/${folderName}`)}`);
    const body = await listing.json();
    if (!listing.ok || body.entries?.length !== ENTRIES) {
      throw new Error(`unexpected listing: ${listing.status} ${JSON.stringify(body).slice(0, 300)}`);
    }
    const firstListing = performance.now() - started;
    const stopping = performance.now();
    server.kill("SIGTERM");
    const exit = await exited;
    const stop = performance.now() - stopping;
    if (exit.code !== 0) throw new Error(`SIGTERM ended the server with ${JSON.stringify(exit)}:\n${stderr}`);
    return { health, firstListing, stop };
  } finally {
    server.kill("SIGKILL");
    rmSync(configDir, { recursive: true, force: true });
  }
}

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? Number.POSITIVE_INFINITY;
};

prepareFolder();
const samples = [];
for (let run = 0; run < runs; run += 1) samples.push(await measureOnce(run));

const rows = [
  ["health", "Start to `/api/v1/health` OK"],
  ["firstListing", `Start to first listing of ${ENTRIES.toLocaleString("en")} entries`],
  ["stop", "SIGTERM to exit"],
].map(([key, label]) => {
  const values = samples.map((sample) => sample[key]);
  return { label, values, median: median(values), budget: BUDGET_MS[key] };
});

const table = [
  `### Startup (median of ${runs} runs)`,
  "",
  "| Measure | Median | Budget | Runs |",
  "| --- | --- | --- | --- |",
  ...rows.map(
    (row) =>
      `| ${row.label} | ${row.median.toFixed(0)} ms | ${row.budget} ms | ${row.values.map((ms) => ms.toFixed(0)).join(", ")} |`,
  ),
  "",
].join("\n");
console.log(table);
// The job summary of GitHub Actions, when running there.
const { GITHUB_STEP_SUMMARY: summary } = process.env;
if (summary) appendFileSync(summary, `${table}\n`);

const over = rows.filter((row) => row.median > row.budget);
for (const row of over)
  console.error(`Over budget: ${row.label}: ${row.median.toFixed(0)} ms > ${row.budget} ms`);
process.exit(over.length > 0 ? 1 : 0);
