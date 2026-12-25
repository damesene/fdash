import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { buildRelease } from "../../rust/build-release.mjs";
import { ApiClient } from "./api-client.ts";
import { stageCoreBundle } from "./core-bundle.ts";
import { type BenchRoot, launch } from "./core-target.ts";
import { EventStream } from "./event-stream.ts";
import { dataPattern, ensureFreeSpace, freeBytes, removePath } from "./fixtures.ts";
import { currentLoad, describeMachine, gitCommit } from "./machine.ts";
import type { BenchOptions, Sizes } from "./options.ts";
import { pluginForms } from "./plugin-forms.ts";
import { openProcessSampler } from "./process-sampler.ts";
import { renderSummary } from "./report.ts";
import {
  type BenchResult,
  BenchResultSchema,
  RESULT_SCHEMA_VERSION,
  type ScenarioResult,
} from "./result-schema.ts";
import { runScenario } from "./runner.ts";
import { FIXTURES } from "./scenario.ts";
import { runColdStart, runWorkerStart, SCENARIOS } from "./scenarios/index.ts";

/** Disk space the largest moment of a run needs: the 2 GiB file and its copy, the 1 GiB file, an upload, small files. */
function diskNeeded(sizes: Sizes): number {
  const smallFiles = sizes.smallFiles * Math.max(4096, sizes.smallFileBytes) * 4;
  return 2 * sizes.bigCopyBytes + sizes.bigReadBytes + sizes.uploadBytes + smallFiles;
}

export function stamp(date: Date): string {
  return date.toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
}

export interface BenchOutput {
  readonly result: BenchResult;
  readonly jsonPath: string;
  readonly markdownPath: string;
}

/** Runs the whole suite against one core and writes the result file and its Markdown summary. */
export async function runBench(options: BenchOptions, repo: string): Promise<BenchOutput> {
  const startedAt = new Date();
  const [rootA, rootB]: readonly BenchRoot[] = options.attachedRoots ?? [
    { id: "a", dir: join(options.workDir, "roots", "a") },
    { id: "b", dir: join(options.workDir, "roots", "b") },
  ];
  if (rootA === undefined || rootB === undefined) throw new Error("two roots are needed");
  const roots = { a: rootA, b: rootB };
  for (const root of [rootA, rootB]) await mkdir(root.dir, { recursive: true });
  await ensureFreeSpace(rootA.dir, diskNeeded(options.sizes));
  const machine = describeMachine(await freeBytes(rootA.dir));
  const pattern = dataPattern();
  const selected = (id: string) => options.only === undefined || options.only.has(id);
  const scenarios: ScenarioResult[] = [];
  if (options.bundleInto !== undefined) {
    process.stdout.write("building the runtime bundle\n");
    await stageCoreBundle(repo, options.bundleInto);
  }
  if (options.bundleInto !== undefined && options.rustBinary === undefined) await buildRelease(repo);
  const plugins = await pluginForms(options.target);
  const sampled = options.target.kind === "start" || options.target.pid !== undefined;
  const sampler = sampled ? await openProcessSampler() : undefined;
  let build = "unknown";
  let apiVersion: string | undefined;
  try {
    if (selected("cold-start")) {
      process.stdout.write("cold-start\n");
      scenarios.push(await runColdStart({ ...options, target: options.target, roots, pattern, sampler }));
    }
    if (selected("worker-start")) {
      process.stdout.write("worker-start\n");
      scenarios.push(await runWorkerStart(options.target, options.repeats));
    }
    const configDir = join(options.workDir, "config-main");
    const { instance, build: version } = await launch(options.target, configDir, [rootA, rootB]);
    build = version;
    const events = await EventStream.open(instance.origin);
    apiVersion = events.apiVersion;
    const tree = instance.pid === undefined ? undefined : await sampler?.track(instance.pid);
    const context = {
      api: new ApiClient(instance.origin),
      events,
      roots,
      sizes: options.sizes,
      pattern,
      compiledPlugins: options.target.kind === "start" ? join(configDir, "cache", "plugins") : undefined,
      jobTimeoutMs: options.mode === "smoke" ? 60_000 : 900_000,
    };
    try {
      for (const scenario of SCENARIOS.filter((candidate) => selected(candidate.id))) {
        process.stdout.write(`${scenario.id}\n`);
        scenarios.push(await runScenario(scenario, context, options.repeats, tree));
      }
    } finally {
      events.close();
      await instance.stop();
    }
    if (events.resyncs > 0)
      process.stderr.write(`warning: the core sent ${events.resyncs} resync messages\n`);
  } finally {
    await sampler?.close();
    if (!options.keep) await removeTestData(options, rootA, rootB);
  }
  const result = BenchResultSchema.parse({
    schema: RESULT_SCHEMA_VERSION,
    startedAt: startedAt.toISOString(),
    finishedAt: new Date().toISOString(),
    mode: options.mode,
    core: {
      label: options.label,
      build,
      ...optional("apiVersion", apiVersion),
      ...(options.target.kind === "start"
        ? { command: options.target.command.join(" "), env: { ...options.target.extraEnv } }
        : {}),
      baseUrl:
        options.target.kind === "start" ? `http://127.0.0.1:${options.target.port}` : options.target.origin,
      runtime: options.runtime,
      ...(plugins === undefined ? {} : { plugins }),
      ...optional("commit", gitCommit(repo)),
    },
    machine: { ...machine, loadAverageAfter: currentLoad() },
    memorySupported: sampler !== undefined,
    scenarios,
  } satisfies BenchResult);
  await mkdir(options.outDir, { recursive: true });
  const name = `core-${options.label}-${options.mode}-${stamp(startedAt)}`;
  const jsonPath = join(options.outDir, `${name}.json`);
  const markdownPath = join(options.outDir, `${name}.md`);
  await writeFile(jsonPath, `${JSON.stringify(result, null, 2)}\n`);
  await writeFile(markdownPath, renderSummary(result));
  return { result, jsonPath, markdownPath };
}

function optional<K extends string>(key: K, value: string | undefined): Partial<Record<K, string>> {
  return value === undefined ? {} : ({ [key]: value } as Record<K, string>);
}

/** Deletes the test data: the whole work folder of a started core, the fixtures in attached roots. */
async function removeTestData(options: BenchOptions, rootA: BenchRoot, rootB: BenchRoot): Promise<void> {
  if (options.attachedRoots === undefined) {
    await removePath(options.workDir);
    return;
  }
  for (const name of Object.values(FIXTURES)) await removePath(join(rootA.dir, name));
  await removePath(join(rootB.dir, FIXTURES.work));
}
