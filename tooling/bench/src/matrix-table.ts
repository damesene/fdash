import { difference } from "./answers.ts";
import type { BenchResult, ScenarioResult } from "./result-schema.ts";
import { summarize } from "./stats.ts";

/** One run of one core in a comparison: its result, or why there is none. */
export interface MatrixRun {
  readonly core: string;
  readonly round: number;
  readonly result: BenchResult | undefined;
  readonly error?: string;
}

/** Every sample of one measure of one core, over all rounds. */
export interface Cell {
  readonly median: number;
  readonly min: number;
  readonly max: number;
  readonly samples: number;
}

export interface Row {
  readonly scenario: string;
  readonly measure: string;
  readonly unit: string;
  /** `summary` rows make the table people read first; `detail` ones hold the rest. */
  readonly level: "summary" | "detail";
  /** By core; a core that failed the scenario has a text and no figure. */
  readonly cells: Readonly<Record<string, Cell | string>>;
}

interface Measure {
  readonly name: string;
  readonly unit: string;
  readonly level: Row["level"];
  readonly samples: readonly number[];
}

/** Metrics that are the scenario's time; everything else a scenario answers follows from them. */
const TIMES = new Set(["ms", "firstMessageMs", "healthMs", "firstListingMs", "firstMs", "laterMs"]);

/** The measures of one scenario of one run, its samples as they were taken. */
function measuresOf(scenario: ScenarioResult): Measure[] {
  const measures: Measure[] = [];
  const add = (name: string, unit: string, level: Row["level"], samples: readonly (number | undefined)[]) => {
    const known = samples.filter((sample) => sample !== undefined);
    if (known.length > 0) measures.push({ name, unit, level, samples: known });
  };
  for (const [name, { unit, samples }] of Object.entries(scenario.metrics))
    if (name !== "coreCpuMs") add(name, unit, TIMES.has(name) ? "summary" : "detail", samples);
  add("CPU per repetition", "ms", "summary", scenario.metrics.coreCpuMs?.samples ?? []);
  const { memory, cpu } = scenario;
  if (memory !== undefined) {
    // PSS on Linux, the private working set on Windows; one table holds one system.
    const main = (figures: { pssKiB?: number | undefined; privateWorkingSetKiB?: number | undefined }) => {
      const kib = figures.pssKiB ?? figures.privateWorkingSetKiB;
      return kib === undefined ? undefined : kib / 1024;
    };
    add("peak memory", "MiB", "summary", [main(memory.peak)]);
    if (memory.peakWithoutPlugins !== undefined)
      add("peak memory without plugin processes", "MiB", "summary", [main(memory.peakWithoutPlugins)]);
    add("idle memory before", "MiB", "detail", [main(memory.idle)]);
    add("idle memory after", "MiB", "detail", [main(memory.after)]);
    for (const [role, figures] of Object.entries(memory.peak.byRole))
      add(`peak memory of ${role}`, "MiB", "detail", [main(figures)]);
    for (const [role, figures] of Object.entries(memory.after.byRole))
      add(`idle memory after of ${role}`, "MiB", "detail", [main(figures)]);
    for (const [role, figures] of Object.entries(memory.peak.byRole))
      add(`most processes of ${role}`, "count", "detail", [figures.processes]);
  }
  for (const [role, ms] of Object.entries(cpu?.byRoleMs ?? {}))
    add(`CPU of ${role}, all repetitions`, "ms", "detail", [ms]);
  return measures;
}

/** Why a core has no figures in a scenario; undefined when every run of it did the same as the reference. */
function failureOf(id: string, runs: readonly MatrixRun[], reference: ScenarioResult | undefined) {
  for (const { round, result, error } of runs) {
    const scenario = result?.scenarios.find((candidate) => candidate.id === id);
    if (scenario === undefined) return `failed in round ${round}: ${error ?? "it did not run"}`;
    if (scenario.status === "failed") return `failed in round ${round}: ${scenario.reason ?? ""}`;
    if (scenario.status === "unsupported" && reference?.status === "ok")
      return `failed in round ${round}: ${scenario.reason ?? "not supported"}`;
    const [expected, actual] = [reference?.answer, scenario.answer];
    if (expected !== undefined && expected.digest !== actual?.digest) {
      const how = actual === undefined ? "no answer" : difference(expected, actual);
      return `failed in round ${round}: another answer than the first core's: ${how}`;
    }
  }
  return undefined;
}

export interface MatrixTable {
  readonly rows: readonly Row[];
  /** What failed, each with the core and the scenario; empty in a valid comparison. */
  readonly problems: readonly string[];
}

/**
 * The runs as one table: per scenario and measure the median and the spread of all samples of all
 * rounds. A core that failed a scenario once, or answered something else than the first core, has no
 * figure there, however fast it was.
 */
export function matrixTable(cores: readonly string[], runs: readonly MatrixRun[]): MatrixTable {
  const of = (core: string) => runs.filter((run) => run.core === core);
  const ids = [
    ...new Set(runs.flatMap(({ result }) => result?.scenarios.map((scenario) => scenario.id) ?? [])),
  ];
  const scenarioOf = (run: MatrixRun, id: string) => run.result?.scenarios.find((one) => one.id === id);
  const [first = ""] = cores;
  const problems: string[] = [];
  // Also when no run came as far as a scenario.
  for (const { core, round, error } of runs)
    if (error !== undefined) problems.push(`${core}, round ${round}: ${error}`);
  const rows = ids.flatMap((id): Row[] => {
    const known = of(first).map((run) => scenarioOf(run, id));
    const reference = known.find((scenario) => scenario?.status === "ok") ?? known[0];
    const measured = new Map<string, readonly Measure[] | string>();
    for (const core of cores) {
      const failure = failureOf(id, of(core), reference);
      if (failure !== undefined) problems.push(`${core}, ${id}: ${failure}`);
      const measures = of(core).flatMap((run) => {
        const scenario = scenarioOf(run, id);
        return scenario?.status === "ok" ? measuresOf(scenario) : [];
      });
      measured.set(core, failure ?? (measures.length === 0 ? "not supported" : measures));
    }
    return rowsOf(id, cores, measured);
  });
  return { rows, problems };
}

function rowsOf(
  scenario: string,
  cores: readonly string[],
  measured: ReadonlyMap<string, readonly Measure[] | string>,
): Row[] {
  const names = new Map<string, Measure>();
  for (const measures of measured.values())
    if (typeof measures !== "string")
      for (const one of measures) names.set(one.name, names.get(one.name) ?? one);
  const status: Measure = { name: "status", unit: "", level: "summary", samples: [] };
  const kinds = names.size === 0 ? [status] : [...names.values()];
  return kinds.map(({ name, unit, level }) => {
    const cells: Record<string, Cell | string> = {};
    for (const core of cores) {
      const measures = measured.get(core) ?? "-";
      if (typeof measures === "string") {
        cells[core] = measures;
        continue;
      }
      const samples = measures.filter((one) => one.name === name).flatMap((one) => one.samples);
      const { median, min, max } = summarize(samples);
      cells[core] = samples.length === 0 ? "-" : { median, min, max, samples: samples.length };
    }
    return { scenario, measure: name, unit, level, cells };
  });
}
