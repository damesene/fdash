import type { PluginDto, VfsPathDto } from "@fdash-app/contracts";
import type { Row } from "../../listing/listing-view.ts";
import { needsProbe } from "../../plugins/file-hints.ts";
import { matchedExtension } from "../../plugins/file-match.ts";
import { decideFileType, type FileTypeTable } from "../../plugins/file-types.ts";

/**
 * The longest edge asked for list thumbnails, in device pixels: the largest row icon (32 CSS px)
 * at a pixel ratio of 4. The core picks its smallest bucket (128) for it, so every list shares one
 * rendition per file whatever the density or screen.
 */
export const LIST_THUMBNAIL_EDGE = 128;

/** One item of a hints request for a row's thumbnail. */
export interface RenditionItem {
  readonly path: VfsPathDto;
  /**
   * The row's content decides its type (its extension is missing or ambiguous): the core probes
   * it first, so a `.ts` that is TypeScript gets no video thumbnail.
   */
  readonly probe: boolean;
  readonly rendition: true;
}

/** Whether an enabled rendition plugin names the file, by extension or by its type. */
export function mayHaveRendition(name: string, plugins: readonly PluginDto[], table: FileTypeTable): boolean {
  const decided = decideFileType(name, table);
  const typeId = decided.pending ? undefined : decided.fileType?.id;
  return plugins.some(
    (plugin) =>
      plugin.status === "enabled" &&
      (plugin.renditions ?? []).some(
        (role) =>
          matchedExtension(name, role.extensions) !== undefined ||
          (typeId !== undefined && role.fileTypes.includes(typeId)),
      ),
  );
}

/**
 * The thumbnails to ask for the rows of a block: files only (not `..`, roots or folders) a
 * rendition plugin may cover, and files whose type waits for the probe (they may turn out to be
 * of a covered type; the core answers `none` otherwise).
 */
export function renditionItems(
  rows: readonly Row[],
  plugins: readonly PluginDto[],
  table: FileTypeTable,
): readonly RenditionItem[] {
  return rows.flatMap((row): RenditionItem[] => {
    if (row.kind !== "file") return [];
    const probe = needsProbe(row.displayName, table);
    return probe || mayHaveRendition(row.displayName, plugins, table)
      ? [{ path: row.path, probe, rendition: true }]
      : [];
  });
}
