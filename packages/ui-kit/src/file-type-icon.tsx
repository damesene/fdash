import {
  CornerLeftUp,
  File,
  FileArchive,
  FileImage,
  FileMusic,
  FileQuestion,
  FileSymlink,
  FileText,
  FileVideo,
  Folder,
  HardDrive,
  type LucideIcon,
} from "lucide-react";
import { cn } from "./cn.ts";

/** What an entry is, as its icon shows it (the app decides it, e.g. from the extension). */
export type FileIconType =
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

const ICONS: Readonly<Record<FileIconType, LucideIcon>> = {
  root: HardDrive,
  parent: CornerLeftUp,
  folder: Folder,
  symlink: FileSymlink,
  file: File,
  audio: FileMusic,
  image: FileImage,
  video: FileVideo,
  document: FileText,
  archive: FileArchive,
  other: FileQuestion,
};

/**
 * The large type icon of a list row; folders and roots in the accent colour, the parent row's
 * up arrow too (no fill: it is not a folder of its own).
 */
export function FileTypeIcon({
  type,
  className,
}: {
  readonly type: FileIconType;
  readonly className?: string;
}) {
  const Icon = ICONS[type];
  return (
    <Icon
      aria-hidden="true"
      data-testid="file-type-icon"
      strokeWidth={1.5}
      className={cn(
        "size-row-icon shrink-0",
        type === "folder" || type === "root"
          ? "fill-folder-icon-fill text-accent"
          : type === "parent"
            ? "text-accent"
            : "text-muted-fg",
        className,
      )}
    />
  );
}
