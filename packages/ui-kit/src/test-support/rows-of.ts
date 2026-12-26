import type { FileListProps, FileListRow } from "../file-list.tsx";

/** The rows of a list, as its props take them. */
export function rowsOf(rows: readonly FileListRow[]): Pick<FileListProps, "count" | "rowAt"> {
  return { count: rows.length, rowAt: (index) => rows[index] };
}
