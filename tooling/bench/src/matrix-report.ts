import type { ComparedCore } from "./cores.ts";
import type { Cell, MatrixRun, MatrixTable, Row } from "./matrix-table.ts";
import { formsText } from "./plugin-forms.ts";
import { formatNumber, mainMeasure } from "./report.ts";
import type { BenchResult } from "./result-schema.ts";

export interface MatrixReport extends MatrixTable {
  readonly mode: BenchResult["mode"];
  readonly startedAt: string;
  readonly finishedAt: string;
  readonly cores: readonly ComparedCore[];
  /** The cores of every round in the order they ran. */
  readonly order: readonly (readonly string[])[];
  readonly rustBinary: { readonly path: string; readonly bytes: number; readonly sha256: string } | undefined;
  /** Of the first run that has one: they share the machine. */
  readonly sample: BenchResult | undefined;
  /** By core: the form of its plugins, as a sentence. */
  readonly plugins: Readonly<Record<string, string>>;
}

/** The plugins of the cores by their id, from their first runs that have a result. */
export function pluginsOf(runs: readonly MatrixRun[]): Record<string, string> {
  const plugins: Record<string, string> = {};
  for (const { core, result } of runs) if (result !== undefined) plugins[core] ??= formsText(result.core);
  return plugins;
}

/** A median with its spread and, for the cores after the first, its ratio to the first core's. */
function cellText(cell: Cell | string | undefined, first: Cell | string | undefined): string {
  if (cell === undefined) return "-";
  // Why it failed stands above the tables.
  if (typeof cell === "string") return cell.startsWith("failed") ? "**failed**" : cell;
  const spread = cell.samples > 1 ? ` (${formatNumber(cell.min)} to ${formatNumber(cell.max)})` : "";
  const ratio =
    cell === first || first === undefined || typeof first === "string" || first.median === 0
      ? ""
      : `, **${(cell.median / first.median).toFixed(2)}x**`;
  return `${formatNumber(cell.median)}${spread}${ratio}`;
}

function table(rows: readonly Row[], cores: readonly ComparedCore[]): string[] {
  const [first] = cores;
  return [
    `| Scenario | Measure | ${cores.map(({ title }) => title).join(" | ")} |`,
    `| --- | --- | ${cores.map(() => "---").join(" | ")} |`,
    ...rows.map(({ scenario, measure, unit, cells }) => {
      const reference = first === undefined ? undefined : cells[first.id];
      const texts = cores.map(({ id }) => cellText(cells[id], reference));
      return `| ${scenario} | ${measure}${unit === "" ? "" : ` (${unit})`} | ${texts.join(" | ")} |`;
    }),
    "",
  ];
}

/** The start of the executable stands on lines of its own, above the scenarios every job's start is part of. */
const isStart = ({ scenario, measure }: Row) =>
  scenario === "worker-start" || (scenario === "cold-start" && measure === "healthMs");

/** The comparison as Markdown. */
export function renderMatrix(report: MatrixReport): string {
  const { cores, order, rows, sample, problems, rustBinary } = report;
  const summary = rows.filter((row) => row.level === "summary");
  const memory = sample === undefined ? undefined : mainMeasure(sample)?.label;
  return [
    `# fdash core comparison (${report.mode})`,
    "",
    ...(report.mode === "smoke" ? ["A smoke run: it proves the harness, its figures mean nothing.", ""] : []),
    ...(problems.length === 0
      ? []
      : ["**Not a valid comparison:**", "", ...problems.map((text) => `- ${text.replace(/\s+/g, " ")}`), ""]),
    `${report.startedAt} to ${report.finishedAt}. ` +
      (sample === undefined
        ? ""
        : `${sample.machine.cpuModel}, ${sample.machine.cores} cores, ${sample.machine.os} (${sample.machine.kernel}), Node ${sample.machine.node}.`),
    "",
    `${order.length} rounds, in the order ${order.map((round) => round.join(", ")).join("; ")}.`,
    ...(rustBinary === undefined
      ? []
      : ["", `Rust executable: ${(rustBinary.bytes / 1e6).toFixed(1)} MB, SHA-256 ${rustBinary.sha256}.`]),
    "",
    "Each figure is the median of all samples of all rounds, with the lowest and the highest in brackets, and",
    `the ratio to ${cores[0]?.title ?? "the first"} (below 1: less).${memory === undefined ? "" : ` Memory is the ${memory} of every process of the core.`}`,
    "`checksum-big-file`, `thumbnails`, `plugin-start-*` and `zip-*` measure the code of plugins, whose form is part of what",
    "was compared:",
    "",
    ...cores.map(({ id, title }) => `- ${title}: ${report.plugins[id] ?? "it has no result"}.`),
    "",
    "## Start of the executable",
    "",
    ...table(summary.filter(isStart), cores),
    "## Scenarios",
    "",
    ...table(
      summary.filter((row) => !isStart(row)),
      cores,
    ),
    "## Details",
    "",
    ...table(
      rows.filter((row) => row.level === "detail"),
      cores,
    ),
  ].join("\n");
}
