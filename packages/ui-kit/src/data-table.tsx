import { cn } from "./cn.ts";

export interface DataTableColumn {
  readonly id: string;
  readonly title: string;
  /** Numbers are right-aligned and keep their digits in columns. */
  readonly numeric?: boolean;
}

export interface DataTableProps {
  /** The accessible name of the table. */
  readonly label: string;
  readonly columns: readonly DataTableColumn[];
  /** Cell texts per row, by column id; a missing cell is empty. */
  readonly rows: readonly Readonly<Record<string, string>>[];
}

/**
 * A read-only table of text cells with a header row (a plugin's report): scrolls inside its own box
 * in both directions, so long values (checksums) never widen the page.
 */
export function DataTable({ label, columns, rows }: DataTableProps) {
  return (
    <div className="max-h-[60dvh] overflow-auto rounded border border-border">
      <table aria-label={label} className="w-full border-collapse text-sm">
        <thead className="sticky top-0 bg-surface">
          <tr>
            {columns.map((column) => (
              <th
                key={column.id}
                scope="col"
                className={cn(
                  "border-b border-border px-2 py-1 font-semibold",
                  column.numeric === true ? "text-right" : "text-left",
                )}
              >
                {column.title}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            // Report rows have no identity of their own; their order never changes while shown.
            // biome-ignore lint/suspicious/noArrayIndexKey: rows are static report data.
            <tr key={index} className="border-b border-border last:border-b-0">
              {columns.map((column) => (
                <td
                  key={column.id}
                  className={cn(
                    "px-2 py-1 align-top",
                    column.numeric === true ? "text-right tabular-nums" : "wrap-anywhere",
                  )}
                >
                  {row[column.id] ?? ""}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
