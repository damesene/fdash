import {
  CornerLeftUp,
  File,
  FileQuestion,
  FileSymlink,
  Folder,
  HardDrive,
  type LucideIcon,
} from "lucide-react";
import { cn } from "./cn.ts";
import { MaskIcon } from "./mask-icon.tsx";

/**
 * What an entry is, as the core knows it (OQ-7): roots, folders, links, files and other items.
 * Formats are file types of plugins, drawn from their own icons (`svg`).
 */
export type FileIconType = "root" | "parent" | "folder" | "symlink" | "file" | "other";

const ICONS: Readonly<Record<FileIconType, LucideIcon>> = {
  root: HardDrive,
  parent: CornerLeftUp,
  folder: Folder,
  symlink: FileSymlink,
  file: File,
  other: FileQuestion,
};

/**
 * The large type icon of a list row; folders and roots in the accent colour, the parent row's
 * up arrow too (no fill: it is not a folder of its own). A file of a type a plugin declares shows
 * that type's icon (`svg`, a CSS mask, never markup) in the colour of files.
 */
export function FileTypeIcon({
  type,
  svg,
  className,
}: {
  readonly type: FileIconType;
  /** The sanitised SVG of the file's type, from its plugin. */
  readonly svg?: string;
  readonly className?: string;
}) {
  const tone =
    type === "folder" || type === "root"
      ? "fill-folder-icon-fill text-accent"
      : type === "parent"
        ? "text-accent"
        : "text-muted-fg";
  if (svg !== undefined) {
    return (
      <span
        aria-hidden="true"
        data-testid="file-type-icon"
        className={cn("inline-block size-row-icon shrink-0", tone, className)}
      >
        <MaskIcon svg={svg} />
      </span>
    );
  }
  const Icon = ICONS[type];
  return (
    <Icon
      aria-hidden="true"
      data-testid="file-type-icon"
      strokeWidth={1.5}
      className={cn("size-row-icon shrink-0", tone, className)}
    />
  );
}
