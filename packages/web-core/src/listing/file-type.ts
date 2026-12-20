/**
 * What kind of item a row is, as its icon shows it (brief 11.7 item 11, the phone's two-line rows):
 * folders and roots by kind, files by extension. Pure, so the icon is the same everywhere.
 */
import { extensionOf, type Row } from "./listing-view.ts";

export type EntryIcon =
  | "root"
  | "parent"
  | "folder"
  | "symlink"
  | "file"
  | "audio"
  | "image"
  | "video"
  | "document"
  | "archive"
  | "other";

const BY_EXTENSION: ReadonlyMap<string, EntryIcon> = new Map(
  (
    [
      ["audio", ["mp3", "flac", "ogg", "oga", "opus", "wav", "m4a", "aac", "wma", "aiff", "ape", "mka"]],
      [
        "image",
        [
          "jpg",
          "jpeg",
          "png",
          "gif",
          "webp",
          "bmp",
          "tif",
          "tiff",
          "svg",
          "heic",
          "heif",
          "avif",
          "raw",
          "ico",
        ],
      ],
      [
        "video",
        ["mkv", "mp4", "m4v", "avi", "mov", "wmv", "webm", "mpg", "mpeg", "ts", "m2ts", "flv", "3gp"],
      ],
      [
        "document",
        [
          "txt",
          "md",
          "pdf",
          "doc",
          "docx",
          "odt",
          "rtf",
          "xls",
          "xlsx",
          "ods",
          "csv",
          "ppt",
          "pptx",
          "odp",
          "epub",
          "log",
          "nfo",
          "srt",
        ],
      ],
      ["archive", ["zip", "7z", "rar", "tar", "gz", "tgz", "bz2", "xz", "zst", "iso", "cab"]],
    ] as const
  ).flatMap(([icon, extensions]) => extensions.map((extension) => [extension, icon] as const)),
);

/** The icon of a row: by kind, and for a file by its extension (case-insensitive). */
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
      return BY_EXTENSION.get(extensionOf(row).toLowerCase()) ?? "file";
  }
}
