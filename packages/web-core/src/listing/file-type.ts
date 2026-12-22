/**
 * The generic icon of a row (brief 11.7 item 11, OQ-7): what the core itself knows about an item,
 * its kind. Formats (audio, images, archives) are file types that plugins declare, the built-in
 * "File types" plugin among them (`plugins/file-types.ts`); a file no enabled plugin names keeps
 * the generic file icon. Pure, so the icon is the same everywhere.
 */
import type { Row } from "./listing-view.ts";

export type EntryIcon = "root" | "parent" | "folder" | "symlink" | "file" | "other";

/** The generic icon of a row, by its kind. */
export function entryIcon(row: Row): EntryIcon {
  switch (row.kind) {
    case "root":
      return "root";
    case "parent":
      return "parent";
    case "directory":
      return "folder";
    case "symlink":
      return "symlink";
    case "other":
      return "other";
    case "file":
      return "file";
  }
}
