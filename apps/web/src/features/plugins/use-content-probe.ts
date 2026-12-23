import type { FileListRow } from "@fdash-app/ui-kit";
import { COLUMN_BLOCK_ROWS, probedFiles, probedType, type Row, rowIcon } from "@fdash-app/web-core";
import { useCallback, useEffect, useMemo } from "react";
import { useContentTypes } from "./use-content-types.ts";
import { useFileTypes } from "./use-file-types.ts";

/**
 * The content probe for the rows a list shows (ADR-0034): rows whose extension is missing or
 * claimed by several types get their type from the core's probe, asked per block of rows in view
 * (`blocks`, like plugin columns) and cached per file revision (`useContentTypes`); the listing
 * never waits for it. `withProbedIcons` gives such rows the neutral icon until the answer, then
 * their probed type's icon.
 */
export function useContentProbe(rows: readonly Row[], blocks: readonly number[]) {
  const types = useContentTypes();
  const fileTypes = useFileTypes();
  const asked = useMemo(
    () =>
      blocks.flatMap((block) =>
        probedFiles(rows.slice(block * COLUMN_BLOCK_ROWS, (block + 1) * COLUMN_BLOCK_ROWS), fileTypes),
      ),
    [blocks, rows, fileTypes],
  );
  useEffect(() => {
    if (asked.length > 0) void types.request(asked, "list");
  }, [asked, types]);
  const version = types.version();

  // biome-ignore lint/correctness/useExhaustiveDependencies: `version` changes with every answer the store (read through `types`) receives.
  return useCallback(
    (cells: readonly FileListRow[]): readonly FileListRow[] => {
      if (asked.length === 0) return cells;
      const probed = new Set(asked.map((file) => file.path));
      return cells.map((cell, index) => {
        const row = rows[index];
        if (row === undefined || row.kind !== "file" || !probed.has(row.path)) return cell;
        const answer = types.known(row, "list");
        const { icon, fileType } = rowIcon(row, fileTypes, { probed: probedType(true, answer) });
        const { iconSvg: _old, ...rest } = cell;
        return fileType === undefined ? { ...rest, icon } : { ...rest, icon, iconSvg: fileType.iconSvg };
      });
    },
    [asked, rows, fileTypes, types, version],
  );
}
