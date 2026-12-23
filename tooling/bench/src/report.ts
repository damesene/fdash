import type { BenchResult, MemorySnapshot, ScenarioResult } from "./result-schema.ts";

/** A number for a table: integers above 100, one decimal below. */
function formatNumber(value: number | undefined): string {
  if (value === undefined || Number.isNaN(value)) return "-";
  return Math.abs(value) >= 100 ? Math.round(value).toLocaleString("en") : value.toFixed(1);
}

const mib = (kib: number | undefined) => (kib === undefined ? undefined : kib / 1024);

function roles(snapshot: MemorySnapshot | undefined): string {
  if (snapshot === undefined) return "-";
  return Object.entries(snapshot.byRole)
    .map(
      ([role, memory]) =>
        `${role} ${formatNumber(mib(memory.pssKiB))}${memory.processes > 1 ? ` (${memory.processes})` : ""}`,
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
  const lines = [
    `# fdash core benchmark: ${core.label} ${core.build}${core.commit === undefined ? "" : ` (${core.commit})`}`,
    "",
    `${result.mode} run, ${result.startedAt} to ${result.finishedAt}. ${machine.cpuModel}, ${machine.cores} cores, ` +
      `${formatNumber(machine.memoryMiB)} MiB RAM, ${machine.os} (${machine.kernel}), Node ${machine.node}. ` +
      `Load average before ${machine.loadAverageBefore.map((load) => load.toFixed(2)).join(" ")}, ` +
      `after ${machine.loadAverageAfter.map((load) => load.toFixed(2)).join(" ")}.`,
    "",
    "Times are medians of the measured repetitions (p95 in brackets). Memory is the PSS of every process of the",
    "core in MiB: before the measured repetitions (idle), the largest total while they ran (peak) and one second",
    "after. Core CPU is the CPU time of the whole process tree per repetition.",
    "",
    "| Scenario | Result | Core CPU (ms) | Idle PSS | Peak PSS | After PSS | Peak by role (MiB) | Events/s |",
    "| --- | --- | --- | --- | --- | --- | --- | --- |",
    ...result.scenarios
      .map((scenario) =>
        [
          scenario.id,
          headline(scenario),
          formatNumber(scenario.metrics.coreCpuMs?.median),
          formatNumber(mib(scenario.memory?.idle.pssKiB)),
          formatNumber(mib(scenario.memory?.peak.pssKiB)),
          formatNumber(mib(scenario.memory?.after.pssKiB)),
          roles(scenario.memory?.peak),
          formatNumber(scenario.events?.perSecond),
        ].join(" | "),
      )
      .map((row) => `| ${row} |`),
    "",
  ];
  if (!result.memorySupported)
    lines.push("Memory and CPU sampling is not supported on this OS (Linux /proc only).", "");
  return lines.join("\n");
}

function ratio(a: number | undefined, b: number | undefined): string {
  if (a === undefined || b === undefined || Number.isNaN(a) || Number.isNaN(b) || a === 0) return "-";
  return `${(b / a).toFixed(2)}x`;
}

/** A side-by-side table of two runs, with B / A per metric (below 1: B is smaller). */
export function renderComparison(a: BenchResult, b: BenchResult): string {
  const lines = [
    `# fdash core benchmark: ${a.core.label} (A) vs ${b.core.label} (B)`,
    "",
    `A: ${a.core.label} ${a.core.build}, ${a.startedAt}, ${a.machine.cpuModel}, load ${a.machine.loadAverageBefore[0]?.toFixed(2) ?? "-"}.`,
    `B: ${b.core.label} ${b.core.build}, ${b.startedAt}, ${b.machine.cpuModel}, load ${b.machine.loadAverageBefore[0]?.toFixed(2) ?? "-"}.`,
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
    const memoryRows: Array<[string, number | undefined, number | undefined]> = [
      ["peak PSS (MiB)", mib(left.memory?.peak.pssKiB), mib(right.memory?.peak.pssKiB)],
      ["idle PSS (MiB)", mib(left.memory?.idle.pssKiB), mib(right.memory?.idle.pssKiB)],
      ["after PSS (MiB)", mib(left.memory?.after.pssKiB), mib(right.memory?.after.pssKiB)],
      ["peak RSS (MiB)", mib(left.memory?.peak.rssKiB), mib(right.memory?.peak.rssKiB)],
      ["events/s", left.events?.perSecond, right.events?.perSecond],
    ];
    for (const [name, x, y] of memoryRows) {
      if (x !== undefined || y !== undefined)
        lines.push(`| ${id} | ${name} | ${formatNumber(x)} | ${formatNumber(y)} | ${ratio(x, y)} |`);
    }
  }
  lines.push("");
  return lines.join("\n");
}
