import { join } from "node:path";
import { formatPathText } from "@fdash-app/contracts";
import { ApiClient } from "../api-client.ts";
import { type BenchRoot, startCore, type TargetSpec, waitForHealth } from "../core-target.ts";
import { writeFolder } from "../fixtures.ts";
import { MEMORY_MEASURES } from "../memory-measures.ts";
import type { Repeats, Sizes } from "../options.ts";
import type { ProcessSampler } from "../process-tree.ts";
import { memoryOf } from "../resource-monitor.ts";
import type { MemorySnapshot, ScenarioResult } from "../result-schema.ts";
import { metricsOf } from "../runner.ts";
import type { RepetitionValues } from "../scenario.ts";
import { diskPath, FIXTURES, vfsPath } from "../scenario.ts";

const UNITS = {
  healthMs: "ms",
  firstListingMs: "ms",
  stopMs: "ms",
  ...Object.fromEntries(MEMORY_MEASURES.map(({ metric }) => [metric, "MiB"])),
  processes: "count",
};

/**
 * Cold start (brief 14 item 9, like `pnpm measure:startup`): a fresh core with a fresh
 * configuration folder, from spawning it to `GET /health` answering 200 and to the first complete
 * listing of the 10,000-entry folder; its memory right after that listing; SIGTERM to exit.
 */
export async function runColdStart(input: {
  readonly target: TargetSpec;
  readonly roots: { readonly a: BenchRoot; readonly b: BenchRoot };
  readonly sizes: Sizes;
  readonly repeats: Repeats;
  readonly workDir: string;
  readonly pattern: Buffer;
  readonly sampler: ProcessSampler | undefined;
}): Promise<ScenarioResult> {
  const { target, roots, sizes, repeats } = input;
  const base = {
    id: "cold-start",
    title: "Cold start to health and to the first 10,000-entry listing",
    warmup: repeats.warmup,
    repetitions: repeats.coldStarts,
    parameters: { entries: sizes.listSmall },
  };
  if (target.kind !== "start") {
    return {
      ...base,
      status: "unsupported",
      reason: "the suite attached to a running core",
      wallMs: 0,
      metrics: {},
    };
  }
  const wallStart = performance.now();
  const measured: RepetitionValues[] = [];
  try {
    await writeFolder(diskPath(roots.a, FIXTURES.listSmall), sizes.listSmall, 0, input.pattern);
    for (let index = 0; index < repeats.warmup + repeats.coldStarts; index += 1) {
      const values = await coldStartOnce(
        target,
        [roots.a, roots.b],
        join(input.workDir, `config-cold-${index}`),
        sizes,
        input.sampler,
      );
      if (index >= repeats.warmup) measured.push(values);
      process.stdout.write(
        `  cold-start ${index < repeats.warmup ? "warm-up" : `#${index - repeats.warmup + 1}`}: ` +
          `health=${values.healthMs?.toFixed(0)} listing=${values.firstListingMs?.toFixed(0)} stop=${values.stopMs?.toFixed(0)}\n`,
      );
    }
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return {
      ...base,
      status: "failed",
      reason,
      wallMs: performance.now() - wallStart,
      metrics: metricsOf(UNITS, measured),
    };
  }
  return {
    ...base,
    status: "ok",
    wallMs: performance.now() - wallStart,
    metrics: metricsOf(UNITS, measured),
  };
}

function memoryMetrics(memory: MemorySnapshot): RepetitionValues {
  const values: Record<string, number> = { processes: memory.processes };
  for (const { field, metric } of MEMORY_MEASURES) {
    const kib = memory[field];
    if (kib !== undefined) values[metric] = kib / 1024;
  }
  return values;
}

async function coldStartOnce(
  target: Extract<TargetSpec, { kind: "start" }>,
  roots: readonly [BenchRoot, BenchRoot],
  configDir: string,
  sizes: Sizes,
  sampler: ProcessSampler | undefined,
): Promise<RepetitionValues> {
  const instance = await startCore(target, configDir, roots);
  let stopped = false;
  try {
    const alive = () => instance.pid !== undefined && !stopped;
    await waitForHealth(instance.origin, 60_000, alive);
    const healthMs = performance.now() - instance.spawnedAt;
    const api = new ApiClient(instance.origin);
    const listing = await api.call("listDirectory", {
      query: { path: formatPathText(vfsPath(roots[0], FIXTURES.listSmall)) },
    });
    const firstListingMs = performance.now() - instance.spawnedAt;
    if (listing.entries.length !== sizes.listSmall) {
      throw new Error(`the first listing had ${listing.entries.length} entries, expected ${sizes.listSmall}`);
    }
    const tree = instance.pid === undefined ? undefined : await sampler?.track(instance.pid);
    const memory = tree === undefined ? {} : memoryMetrics(memoryOf(await tree.snapshot()));
    const stop = await instance.stop();
    stopped = true;
    // Windows has no SIGTERM to handle: the core is ended at once, without an exit code.
    if (process.platform !== "win32" && stop.exitCode !== 0)
      throw new Error(`SIGTERM ended the core with exit code ${stop.exitCode}:\n${instance.log()}`);
    return {
      healthMs,
      firstListingMs,
      stopMs: stop.stopMs,
      ...memory,
    };
  } finally {
    if (!stopped) await instance.stop().catch(() => undefined);
  }
}
