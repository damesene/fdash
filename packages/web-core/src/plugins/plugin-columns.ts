import type { PluginDto } from "@fdash-app/contracts";

/** A column an enabled plugin adds to the details list (brief 8.6). */
export interface PluginColumnRef {
  /** Unique in the list: the full column id (`<plugin>.<name>`). */
  readonly id: string;
  readonly pluginId: string;
  readonly title: string;
  readonly type: "text" | "number" | "date" | "badge";
}

/** Rows asked for together: the list asks for the blocks it shows, so scrolling reuses answers. */
export const COLUMN_BLOCK_ROWS = 50;

/** The columns of the enabled plugins, in the order of the plugins and their manifests. */
export function pluginColumns(plugins: readonly PluginDto[]): readonly PluginColumnRef[] {
  return plugins
    .filter((plugin) => plugin.status === "enabled")
    .flatMap((plugin) =>
      (plugin.columns ?? []).map((column) => ({
        id: column.id,
        pluginId: plugin.id,
        title: column.title,
        type: column.type,
      })),
    );
}

/** The blocks of {@link COLUMN_BLOCK_ROWS} rows that rows `first` to `last` (exclusive) touch. */
export function columnBlocks(first: number, last: number): readonly number[] {
  if (last <= first) return [];
  const blocks: number[] = [];
  for (let block = Math.floor(first / COLUMN_BLOCK_ROWS); block * COLUMN_BLOCK_ROWS < last; block += 1) {
    blocks.push(block);
  }
  return blocks;
}

/** A cell as text: numbers in the user's locale, dates with the user's date format, none empty. */
export function columnCellText(
  column: PluginColumnRef,
  value: string | number | null | undefined,
  format: { readonly number: (value: number) => string; readonly date: (ms: number) => string },
): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return column.type === "text" || column.type === "badge" ? value : "";
  if (column.type === "date") return format.date(value);
  return column.type === "number" ? format.number(value) : "";
}
