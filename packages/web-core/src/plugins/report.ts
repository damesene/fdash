import type { JobReportDto } from "@fdash-app/contracts";

type Cell = JobReportDto["rows"][number][string];

/** A report cell as text: numbers and dates as written, nothing for an empty cell. */
function cellText(cell: Cell | undefined, kind: JobReportDto["columns"][number]["kind"]): string {
  if (cell === undefined || cell === null) return "";
  if (kind === "date" && typeof cell === "number") return new Date(cell).toISOString();
  return String(cell);
}

/** A report's rows as cell texts by column id (the report table). */
export function reportCells(report: JobReportDto): readonly Readonly<Record<string, string>>[] {
  return report.rows.map((row) =>
    Object.fromEntries(report.columns.map((column) => [column.id, cellText(row[column.id], column.kind)])),
  );
}

/**
 * A report as tab-separated text with a header line (Copy): pastes into a spreadsheet as a table.
 * Tabs and line breaks inside cells become spaces.
 */
export function reportTsv(report: JobReportDto): string {
  const clean = (text: string) => text.replace(/[\t\r\n]+/g, " ");
  const lines = [report.columns.map((column) => clean(column.title)).join("\t")];
  for (const row of reportCells(report)) {
    lines.push(report.columns.map((column) => clean(row[column.id] ?? "")).join("\t"));
  }
  return `${lines.join("\n")}\n`;
}
