import type { Row } from "@fdash-app/web-core";

/** The translated texts a row needs besides its formatted values. */
export interface RowTexts {
  readonly readOnly: string;
  readonly parent: string;
  /** A folder's description: "Folder", or "Folder, 3 items" when its child count is known. */
  readonly folder: (count: number | undefined, formatted: string) => string;
}

/**
 * A row's accessible description (m6-accessibility item 11): what the row shows besides its
 * name, read after it: read-only, "Folder, N items", the size and the date.
 */
export function rowDescription(
  row: Row,
  cells: { readonly size: string; readonly modified: string; readonly count: string },
  texts: RowTexts,
): string {
  const folder = row.kind === "directory" ? texts.folder(row.childCount, cells.count) : "";
  const parts = [row.readOnly ? texts.readOnly : "", folder, cells.size, cells.modified];
  return parts.filter((part) => part !== "").join(", ");
}
