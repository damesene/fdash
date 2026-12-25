import { type Answer, answerOf, difference } from "./answers.ts";
import type { Repeats } from "./options.ts";
import type { ProcessTree } from "./process-tree.ts";
import { ResourceMonitor } from "./resource-monitor.ts";
import type { Metric, ScenarioResult } from "./result-schema.ts";
import type { BenchContext, RepetitionValues, Scenario } from "./scenario.ts";
import { summarize } from "./stats.ts";

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Metrics from the values of every measured repetition. */
export function metricsOf(
  units: Readonly<Record<string, string>>,
  repetitions: readonly RepetitionValues[],
): Record<string, Metric> {
  const metrics: Record<string, Metric> = {};
  const names = new Set(repetitions.flatMap((values) => Object.keys(values)));
  for (const name of names) {
    const samples = repetitions.map((values) => values[name]).filter((value) => value !== undefined);
    metrics[name] = { unit: units[name] ?? "", samples, ...summarize(samples) };
  }
  return metrics;
}

/** CPU time of the core's whole tree, read around one repetition (outside its timed part). */
async function cpuNow(tree: ProcessTree | undefined): Promise<number | undefined> {
  return (await tree?.snapshot())?.totalCpuMs;
}

/**
 * Runs one scenario: `unsupported` check, `prepare`, the warm-up repetitions, then the measured
 * ones while the process tree is sampled (memory idle, peak, after; CPU), and `cleanup`. A failure
 * is recorded in the result, never thrown, so one broken scenario does not lose the others.
 */
export async function runScenario(
  scenario: Scenario,
  core: Omit<BenchContext, "answer">,
  repeats: Repeats,
  tree: ProcessTree | undefined,
): Promise<ScenarioResult> {
  const repetitions = scenario.heavy === true ? repeats.heavyRepetitions : repeats.repetitions;
  const base = {
    id: scenario.id,
    title: scenario.title,
    warmup: repeats.warmup,
    repetitions,
    parameters: { ...scenario.parameters(core.sizes) },
  };
  let answers: unknown[] = [];
  const context: BenchContext = { ...core, answer: (value) => void answers.push(value) };
  const wallStart = performance.now();
  const reason = await scenario
    .unsupported?.(context)
    .catch((error: unknown) => `check failed: ${message(error)}`);
  if (reason !== undefined) return { ...base, status: "unsupported", reason, wallMs: 0, metrics: {} };

  const measured: RepetitionValues[] = [];
  let monitor: ResourceMonitor | undefined;
  let failure: string | undefined;
  let answer: Answer | undefined;
  try {
    await scenario.prepare?.(context);
    const planned = repeats.warmup + repetitions;
    const unseen = () => scenario.mustSee !== undefined && monitor?.saw(scenario.mustSee) === false;
    for (
      let index = 0;
      index < planned || (index < planned + repeats.unseenRetries && unseen());
      index += 1
    ) {
      const isWarmup = index < repeats.warmup;
      if (index === repeats.warmup) {
        // The measured part starts: events and resources are counted from here.
        context.events.resetCounts();
        monitor = tree === undefined ? undefined : new ResourceMonitor(tree);
        await monitor?.start();
      }
      if (index === planned) monitor?.sampleWithoutPause();
      await scenario.before?.(context, index);
      const cpuBefore = await cpuNow(tree);
      answers = [];
      const values = await scenario.run(context, index);
      const cpuAfter = await cpuNow(tree);
      await scenario.check?.(context, index);
      const answered = answerOf(answers);
      if (answer !== undefined && answer.digest !== answered.digest)
        throw new Error(`repetition ${index + 1} was answered differently: ${difference(answer, answered)}`);
      answer = answered;
      await scenario.after?.(context, index);
      const cpu =
        cpuBefore === undefined || cpuAfter === undefined ? {} : { coreCpuMs: cpuAfter - cpuBefore };
      if (!isWarmup && index < planned) measured.push({ ...values, ...cpu });
      process.stdout.write(
        `  ${scenario.id} ${isWarmup ? "warm-up" : `#${index - repeats.warmup + 1}`}: ${format(values)}\n`,
      );
    }
  } catch (error) {
    failure = message(error);
  }
  const resources = await monitor?.stop(repeats.settleMs);
  const events = context.events.report();
  await scenario.cleanup?.(context).catch((error: unknown) => {
    failure ??= `cleanup failed: ${message(error)}`;
  });
  return {
    ...base,
    status: failure === undefined ? "ok" : "failed",
    ...(failure === undefined ? {} : { reason: failure }),
    wallMs: performance.now() - wallStart,
    metrics: metricsOf({ ...scenario.units, coreCpuMs: "ms" }, measured),
    ...(resources === undefined ? {} : { memory: resources.memory, cpu: resources.cpu }),
    events,
    ...(answer === undefined ? {} : { answer }),
  };
}

function format(values: RepetitionValues): string {
  return Object.entries(values)
    .map(([name, value]) => `${name}=${value >= 100 ? value.toFixed(0) : value.toFixed(1)}`)
    .join(" ");
}
