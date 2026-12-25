import { execFile } from "node:child_process";
import { createReadStream } from "node:fs";
import { mkdir, readdir, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { buildRelease } from "../../rust/build-release.mjs";
import { runBench, stamp } from "./bench.ts";
import { stageCoreBundle } from "./core-bundle.ts";
import { type ComparedCore, comparedCore, wasmPluginsFolder } from "./cores.ts";
import { fileDigest } from "./disk-checks.ts";
import { copyFolder, removePath } from "./fixtures.ts";
import { type MatrixReport, pluginsOf, renderMatrix } from "./matrix-report.ts";
import { type MatrixRun, matrixTable } from "./matrix-table.ts";
import type { MatrixOptions } from "./options.ts";

const run = promisify(execFile);
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** Rest between two runs, so that one core does not pay for what the last one left to be written. */
const REST_MS = 5_000;

/** The order of every round: each begins one core later, so over as many rounds as cores each has every place. */
export function roundOrders<T>(cores: readonly T[], rounds: number): T[][] {
  return Array.from({ length: rounds }, (_, round) =>
    cores.map((_core, place) => cores[(place + round) % cores.length] as T),
  );
}

/**
 * Compares cores on one machine: every core runs the whole suite once per round, with the same data,
 * scenarios and order, and the rounds alternate them. The result of every run is written at once.
 */
export async function runMatrix(
  options: MatrixOptions,
  repo: string,
): Promise<{
  readonly problems: readonly string[];
  readonly markdownPath: string;
  readonly jsonPath: string;
}> {
  if (options.run.mode === "full") await expectPlugins(repo);
  const startedAt = new Date();
  const outDir = join(options.run.outDir, `matrix-${options.run.mode}-${stamp(startedAt)}`);
  await mkdir(outDir, { recursive: true });
  // Beside the work folder, which every run deletes.
  const bundle = `${options.run.workDir}-runtime`;
  process.stdout.write("building the runtime bundle\n");
  await stageCoreBundle(repo, bundle);
  const wasmPlugins = wasmPluginsFolder(bundle);
  await removePath(wasmPlugins);
  await copyFolder(join(bundle, "plugins"), wasmPlugins);
  await putPlugins(options.wasm.plugins, wasmPlugins);
  await putPlugins(options.wasm.javascript, join(bundle, "plugins"));
  const needsRust = options.cores.some((id) => id !== "node");
  const rustBinary = needsRust ? (options.rustBinary ?? (await buildRelease(repo))) : "";
  const cores = distinct(options.cores.map((id) => comparedCore(id, bundle, rustBinary, options.wasm)));
  const rust = needsRust
    ? {
        path: rustBinary,
        bytes: (await stat(rustBinary)).size,
        sha256: await fileDigest(createReadStream(rustBinary)),
      }
    : undefined;
  const order = roundOrders(cores, options.rounds);
  const runs: MatrixRun[] = [];
  try {
    for (const [index, round] of order.entries()) {
      for (const core of round) {
        process.stdout.write(`\n== round ${index + 1} of ${options.rounds}: ${core.title}\n`);
        await rest(options.run.mode === "smoke" ? 0 : REST_MS);
        runs.push(await runCore(core, index + 1, options, outDir, repo));
      }
    }
  } finally {
    if (!options.run.keep) {
      await removePath(bundle);
      await removePath(wasmPlugins);
    }
  }
  const table = matrixTable(
    cores.map(({ id }) => id),
    runs,
  );
  const report: MatrixReport = {
    mode: options.run.mode,
    startedAt: startedAt.toISOString(),
    finishedAt: new Date().toISOString(),
    cores,
    order: order.map((round) => round.map(({ id }) => id)),
    rustBinary: rust,
    plugins: pluginsOf(runs),
    sample: runs.find(({ result }) => result !== undefined)?.result,
    ...table,
  };
  const { sample: _, ...stored } = report;
  const jsonPath = join(outDir, "matrix.json");
  const markdownPath = join(outDir, "matrix.md");
  await writeFile(jsonPath, `${JSON.stringify({ schema: "fdash-bench-matrix/1", ...stored }, null, 2)}\n`);
  await writeFile(markdownPath, renderMatrix(report));
  return { problems: table.problems, markdownPath, jsonPath };
}

/** Puts the plugins of `from` into `target`, in place of those with the same id. */
async function putPlugins(from: string | undefined, target: string): Promise<void> {
  for (const id of from === undefined ? [] : await readdir(from)) {
    await removePath(join(target, id));
    await copyFolder(join(from ?? "", id), join(target, id));
  }
}

/** A comparison without the plugin scenario would look complete: it needs the plugins built. */
async function expectPlugins(repo: string): Promise<void> {
  const built = await readdir(join(repo, "plugins/checksum/dist")).catch(() => []);
  if (built.length === 0)
    throw new Error('the plugins are not built: run pnpm exec turbo run build --filter="./plugins/*"');
}

/** The same core twice (`--cores node,node`) shows the noise of the machine: the second gets a name of its own. */
function distinct(cores: readonly ComparedCore[]): ComparedCore[] {
  return cores.map((core, index) => {
    const before = cores.slice(0, index).filter(({ id }) => id === core.id).length;
    if (before === 0) return core;
    return { ...core, id: `${core.id}-${before + 1}`, title: `${core.title} (${before + 1})` };
  });
}

async function runCore(
  { id, runtime, start }: ComparedCore,
  round: number,
  { run: options, port }: MatrixOptions,
  outDir: string,
  repo: string,
): Promise<MatrixRun> {
  const target = { kind: "start" as const, ...start, port };
  try {
    const { result } = await runBench(
      {
        ...options,
        target,
        runtime,
        bundleInto: undefined,
        buildsRust: false,
        label: `${id}-round-${round}`,
        outDir,
      },
      repo,
    );
    return { core: id, round, result };
  } catch (error) {
    // It did not start or its events broke: a failure of this core, the others go on.
    const reason = error instanceof Error ? error.message : String(error);
    process.stderr.write(`${id} failed: ${reason}\n`);
    return { core: id, round, result: undefined, error: reason };
  }
}

async function rest(ms: number): Promise<void> {
  if (ms === 0) return;
  if (process.platform !== "win32") await run("sync");
  await sleep(ms);
}
