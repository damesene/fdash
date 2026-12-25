import type { FileListRow } from "@fdash-app/ui-kit";
import { extensionOf, type FileTypeTable, nameKey, type Row, rowIcon } from "@fdash-app/web-core";
import type { Formatters } from "../features/panel/format.ts";
import { type RowTexts, rowDescription } from "./row-description.ts";

/** A row's icon as the list draws it: the core's kind, and a file type's own icon (OQ-7). */
function iconOf(row: Row, fileTypes: FileTypeTable): Pick<FileListRow, "icon" | "iconSvg"> {
  const { icon, fileType } = rowIcon(row, fileTypes);
  return fileType === undefined ? { icon } : { icon, iconSvg: fileType.iconSvg };
}

/** A listing row as the file list draws it, with its accessible description. */
export function toFileListRow(
  row: Row,
  formats: Formatters,
  fileTypes: FileTypeTable,
  texts: RowTexts,
): FileListRow {
  if (row.kind === "parent") {
    // `..` with empty columns; read out and shown below the name on a phone as "Parent folder".
    const parent = { name: row.displayName, ext: "", size: "", modified: "", kind: row.kind };
    return {
      ...parent,
      id: nameKey(row.name),
      ...iconOf(row, fileTypes),
      selected: false,
      hidden: false,
      label: texts.parent,
      note: texts.parent,
    };
  }
  const size = row.kind === "file" && row.size !== undefined ? formats.size(row.size) : "";
  const modified = row.kind === "root" ? "" : formats.date(row.mtimeMs);
  const count = row.childCount === undefined ? "" : formats.count(row.childCount);
  const description = rowDescription(row, { size, modified, count }, texts);
  return {
    id: nameKey(row.name),
    name: row.displayName,
    secondary: row.secondary,
    ext: extensionOf(row),
    size,
    modified,
    kind: row.kind,
    ...iconOf(row, fileTypes),
    ...(row.childCount === undefined ? {} : { count }),
    selected: false,
    hidden: row.isHidden,
    ...(description === "" ? {} : { description }),
  };
}
