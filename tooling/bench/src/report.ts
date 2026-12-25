import { MEMORY_MEASURES, type MemoryField } from "./memory-measures.ts";
import { formsText } from "./plugin-forms.ts";
import type { BenchResult, MemorySnapshot, Runtime, ScenarioResult } from "./result-schema.ts";

/** A number for a table: integers above 100, one decimal below. */
export function formatNumber(value: number | undefined): string {
  if (value === undefined || Number.isNaN(value)) return "-";
  return Math.abs(value) >= 100 ? Math.round(value).toLocaleString("en") : value.toFixed(1);
}

const mib = (kib: number | undefined) => (kib === undefined ? undefined : kib / 1024);

/** The main memory figure of a run: the first one its scenarios hold. */
export function mainMeasure(result: BenchResult): (typeof MEMORY_MEASURES)[number] | undefined {
  return MEMORY_MEASURES.find(({ field }) =>
    result.scenarios.some((scenario) => scenario.memory?.peak[field] !== undefined),
  );
}

const RUNTIMES: Readonly<Record<Runtime, string>> = {
  bundle: "the shipped bundle",
  tsc: "the unbundled `tsc` output",
  command: "the core given with `--command`",
  attached: "a core that was already running",
  "rust-release": "the release build of the Rust core",
};

function runtimeOf(result: BenchResult): string {
  const { runtime } = result.core;
  return runtime === undefined ? "a runtime the result does not name" : RUNTIMES[runtime];
}

function roles(snapshot: MemorySnapshot | undefined, field: MemoryField): string {
  if (snapshot === undefined) return "-";
  return Object.entries(snapshot.byRole)
    .map(
      ([role, memory]) =>
        `${role} ${formatNumber(mib(memory[field]))}${memory.processes > 1 ? ` (${memory.processes})` : ""}`,
    )
    .join(", ");
}

function headline(scenario: ScenarioResult): string {
  if (scenario.status !== "ok") return `${scenario.status}: ${scenario.reason ?? ""}`;
  return Object.entries(scenario.metrics)
    .filter(([name]) => name !== "coreCpuMs")
    .map(
      ([name, metric]) =>
        `${name} ${formatNumber(metric.median)} ${metric.unit} (p95 ${formatNumber(metric.p95)})`,
    )
    .join("; ");
}

/** The Markdown summary of one run. */
export function renderSummary(result: BenchResult): string {
  const { machine, core } = result;
  const { field, label } = mainMeasure(result) ?? MEMORY_MEASURES[0];
  const lines = [
    `# fdash core benchmark: ${core.label} ${core.build}${core.commit === undefined ? "" : ` (${core.commit})`}`,
    "",
    `Measured: ${runtimeOf(result)}. Plugins: ${formsText(core)}.`,
    "",
    `${result.mode} run, ${result.startedAt} to ${result.finishedAt}. ${machine.cpuModel}, ${machine.cores} cores, ` +
      `${formatNumber(machine.memoryMiB)} MiB RAM, ${machine.os} (${machine.kernel}), Node ${machine.node}. ` +
      `Load average before ${machine.loadAverageBefore.map((load) => load.toFixed(2)).join(" ")}, ` +
      `after ${machine.loadAverageAfter.map((load) => load.toFixed(2)).join(" ")}.`,
    "",
    `Times are medians of the measured repetitions (p95 in brackets). Memory is the ${label} of every process of the`,
    "core in MiB: before the measured repetitions (idle), the largest total while they ran (peak) and one second",
    "after. Core CPU is the CPU time of the whole process tree per repetition.",
    "",
    `| Scenario | Result | Core CPU (ms) | Idle ${label} | Peak ${label} | After ${label} | Peak by role (MiB) | Events/s |`,
    "| --- | --- | --- | --- | --- | --- | --- | --- |",
    ...result.scenarios
      .map((scenario) =>
        [
          scenario.id,
          headline(scenario),
          formatNumber(scenario.metrics.coreCpuMs?.median),
          formatNumber(mib(scenario.memory?.idle[field])),
          formatNumber(mib(scenario.memory?.peak[field])),
          formatNumber(mib(scenario.memory?.after[field])),
          roles(scenario.memory?.peak, field),
          formatNumber(scenario.events?.perSecond),
        ].join(" | "),
      )
      .map((row) => `| ${row} |`),
    "",
  ];
  if (!result.memorySupported)
    lines.push(
      "Memory and CPU were not sampled (Linux and Windows only, and a core with a known main process).",
      "",
    );
  return lines.join("\n");
}

function ratio(a: number | undefined, b: number | undefined): string {
  if (a === undefined || b === undefined || Number.isNaN(a) || Number.isNaN(b) || a === 0) return "-";
  return `${(b / a).toFixed(2)}x`;
}

/** What makes two runs unlike each other apart from the core: said before the numbers. */
function differences(a: BenchResult, b: BenchResult): string[] {
  const lines: string[] = [];
  if (a.core.runtime !== b.core.runtime)
    lines.push("", `Different runtimes: A measured ${runtimeOf(a)}, B measured ${runtimeOf(b)}.`);
  if (formsText(a.core) !== formsText(b.core))
    lines.push("", `Different forms of plugins: A has ${formsText(a.core)}. B has ${formsText(b.core)}.`);
  const [x, y] = [mainMeasure(a), mainMeasure(b)];
  if (x !== undefined && y !== undefined && x !== y)
    lines.push(
      "",
      `Memory is not comparable: A has the ${x.label} (${a.machine.os}), B the ${y.label} (${b.machine.os}).`,
    );
  return lines;
}

/** A side-by-side table of two runs, with B / A per metric (below 1: B is smaller). */
export function renderComparison(a: BenchResult, b: BenchResult): string {
  const lines = [
    `# fdash core benchmark: ${a.core.label} (A) vs ${b.core.label} (B)`,
    "",
    `A: ${a.core.label} ${a.core.build}, ${a.startedAt}, ${a.machine.cpuModel}, load ${a.machine.loadAverageBefore[0]?.toFixed(2) ?? "-"}.`,
    `B: ${b.core.label} ${b.core.build}, ${b.startedAt}, ${b.machine.cpuModel}, load ${b.machine.loadAverageBefore[0]?.toFixed(2) ?? "-"}.`,
    ...differences(a, b),
    "",
    "| Scenario | Measure | A | B | B / A |",
    "| --- | --- | --- | --- | --- |",
  ];
  const ids = [...new Set([...a.scenarios, ...b.scenarios].map((scenario) => scenario.id))];
  for (const id of ids) {
    const left = a.scenarios.find((scenario) => scenario.id === id);
    const right = b.scenarios.find((scenario) => scenario.id === id);
    if (left?.status !== "ok" || right?.status !== "ok") {
      lines.push(`| ${id} | status | ${left?.status ?? "missing"} | ${right?.status ?? "missing"} | - |`);
      continue;
    }
    const names = [...new Set([...Object.keys(left.metrics), ...Object.keys(right.metrics)])];
    for (const name of names) {
      const x = left.metrics[name];
      const y = right.metrics[name];
      lines.push(
        `| ${id} | ${name} (${x?.unit ?? y?.unit ?? ""}) | ${formatNumber(x?.median)} | ${formatNumber(y?.median)} | ${ratio(x?.median, y?.median)} |`,
      );
    }
    const rows: Array<[string, number | undefined, number | undefined]> = MEMORY_MEASURES.flatMap(
      ({ field, label }) =>
        (["peak", "idle", "after"] as const).map(
          (moment): [string, number | undefined, number | undefined] => [
            `${moment} ${label} (MiB)`,
            mib(left.memory?.[moment][field]),
            mib(right.memory?.[moment][field]),
          ],
        ),
    );
    rows.push(["events/s", left.events?.perSecond, right.events?.perSecond]);
    for (const [name, x, y] of rows) {
      if (x !== undefined || y !== undefined)
        lines.push(`| ${id} | ${name} | ${formatNumber(x)} | ${formatNumber(y)} | ${ratio(x, y)} |`);
    }
  }
  lines.push("");
  return lines.join("\n");
}
