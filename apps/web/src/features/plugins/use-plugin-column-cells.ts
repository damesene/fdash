import { formatPathText } from "@fdash-app/contracts";
import type { FileListRow, FileListVariant } from "@fdash-app/ui-kit";
import {
  COLUMN_BLOCK_ROWS,
  columnCellText,
  type PluginColumnRef,
  pluginColumns,
  type Row,
} from "@fdash-app/web-core";
import { useQueries } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";
import { callValue } from "../core-call.ts";
import { useCoreClient } from "../core-client-context.tsx";
import type { Formatters } from "../panel/format.ts";
import { useDeviceKind } from "../settings/device-kind-context.tsx";
import { usePluginList } from "./use-plugin-list.ts";

type Values = ReadonlyMap<string, string | number | null>;

const NO_COLUMNS: readonly PluginColumnRef[] = [];

/** Whether a row is an entry a plugin can compute a value for (not `..`, not a root). */
const isEntry = (row: Row) => row.kind !== "parent" && row.kind !== "root";

/**
 * The enabled plugins' columns in the details list (brief 8.6, M5-2): the values of the rows on
 * screen, asked for in blocks of rows per column as the list scrolls and cached by the query
 * cache; a block shows empty cells until its answer comes, and a failed block stays empty. The
 * listing itself never waits for them. `blocks` are the blocks in view (`useVisibleBlocks`).
 */
export function usePluginColumnCells(
  rows: readonly Row[],
  variant: FileListVariant,
  formats: Formatters,
  blocks: readonly number[],
) {
  const client = useCoreClient();
  const device = useDeviceKind();
  const plugins = usePluginList().data;
  const columns = useMemo(
    () => (variant === "details" && plugins !== undefined ? pluginColumns(plugins) : NO_COLUMNS),
    [plugins, variant],
  );
  // One answer per column and block, in that order; `combine` keeps the array while they stay.
  const answers = useQueries({
    queries: columns.flatMap((column) =>
      blocks.map((block) => {
        const entries = rows
          .slice(block * COLUMN_BLOCK_ROWS, (block + 1) * COLUMN_BLOCK_ROWS)
          .filter(isEntry);
        const keys = entries.map(
          (row) => `${formatPathText(row.path)}\u0000${row.size ?? ""}\u0000${row.mtimeMs}`,
        );
        return {
          // The plugin computes with its settings for this kind of device (ADR-0053).
          queryKey: ["plugin-column", column.id, device, keys],
          enabled: entries.length > 0,
          retry: false,
          staleTime: 60_000,
          queryFn: async (): Promise<Values> => {
            const { values } = await callValue(
              client.computePluginColumn({
                params: { id: column.pluginId, columnId: column.id },
                body: {
                  paths: entries.map((row) => row.path),
                },
              }),
            );
            return new Map(entries.map((row, index) => [formatPathText(row.path), values[index] ?? null]));
          },
        };
      }),
    ),
    combine: (results) => results.map((result) => result.data),
  });
  const byColumn = useMemo(() => {
    const merged = new Map<string, Map<string, string | number | null>>();
    let index = 0;
    for (const column of columns) {
      const values = new Map<string, string | number | null>();
      for (const _block of blocks) {
        for (const [path, value] of answers[index] ?? []) values.set(path, value);
        index += 1;
      }
      merged.set(column.id, values);
    }
    return merged;
  }, [columns, blocks, answers]);

  const format = useMemo(() => ({ number: formats.count, date: formats.date }), [formats]);
  const withColumns = useCallback(
    (cells: readonly FileListRow[]): readonly FileListRow[] => {
      if (columns.length === 0) return cells;
      return cells.map((cell, index) => {
        const row = rows[index];
        if (row === undefined || !isEntry(row)) return { ...cell, extra: columns.map(() => "") };
        const path = formatPathText(row.path);
        return {
          ...cell,
          extra: columns.map((column) => columnCellText(column, byColumn.get(column.id)?.get(path), format)),
        };
      });
    },
    [columns, rows, byColumn, format],
  );

  return {
    extraColumns: useMemo(() => columns.map((column) => ({ id: column.id, label: column.title })), [columns]),
    withColumns,
  };
}
