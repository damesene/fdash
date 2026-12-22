import type { FileHintDto, PluginDto, VfsPathDto } from "@fdash-app/contracts";
import type { Row } from "../listing/listing-view.ts";
import { matchedExtension } from "./file-match.ts";
import { type FileTypeTable, type ProbedType, resolveFileType } from "./file-types.ts";

/**
 * The longest edge asked for list thumbnails, in device pixels: the largest row icon (32 CSS px)
 * at a pixel ratio of 4. The core picks its smallest bucket (128) for it, so every list shares one
 * rendition per file whatever the density or screen.
 */
export const LIST_THUMBNAIL_EDGE = 128;

/** One item of a hints request for a row, and why it is asked. */
export interface HintItem {
  readonly path: VfsPathDto;
  /** The row's content decides its type: its extension is missing or claimed by several types. */
  readonly probe: boolean;
  /** A rendition plugin may cover it and thumbnails are on. */
  readonly rendition: boolean;
}

/**
 * Whether a file's type waits for the content probe (ADR-0034 amendment): it has no extension and
 * some type declares content rules, or its extension is claimed by several types of which one
 * declares them (`.ts`: video or TypeScript). Other files keep their type by extension at once.
 */
export function needsProbe(name: string, table: FileTypeTable): boolean {
  const withRules = table.types.filter((type) => (type.content?.length ?? 0) > 0);
  if (withRules.length === 0) return false;
  const claiming = table.types.filter((type) => matchedExtension(name, type.extensions) !== undefined);
  if (claiming.length === 0) return lacksExtension(name);
  return (
    new Set(claiming.map((type) => type.id)).size > 1 && claiming.some((type) => withRules.includes(type))
  );
}

/** No dot after the first character: `README`, `.bashrc`, `Makefile`. */
function lacksExtension(name: string): boolean {
  return name.lastIndexOf(".") <= 0;
}

/** Whether an enabled rendition plugin names the file, by extension or by its type. */
export function mayHaveRendition(
  name: string,
  plugins: readonly PluginDto[],
  table: FileTypeTable,
  contentType?: string | null,
): boolean {
  const typeId = contentType ?? resolveFileType(name, table)?.id;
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
 * The hints to ask for the rows of a block: files only (not `..`, roots or folders), each probed
 * when its type waits for the content and asked for a rendition when thumbnails are on and a
 * rendition plugin may cover it. Rows needing neither are left out.
 */
export function hintItems(
  rows: readonly Row[],
  plugins: readonly PluginDto[],
  table: FileTypeTable,
  thumbnails: boolean,
): readonly HintItem[] {
  return rows.flatMap((row) => {
    if (row.kind !== "file") return [];
    const probe = needsProbe(row.displayName, table);
    // A probed file may turn out to be of a covered type: ask, the core answers `none` otherwise.
    const rendition = thumbnails && (probe || mayHaveRendition(row.displayName, plugins, table));
    return probe || rendition ? [{ path: row.path, probe, rendition }] : [];
  });
}

/** What a hint says of the row's type: known once the probe answered, pending while it has not. */
export function probedType(asked: boolean, hint: FileHintDto | undefined): ProbedType | undefined {
  if (!asked) return undefined;
  if (hint === undefined) return { state: "pending" };
  // An unreadable file keeps its type by extension.
  if (hint.error !== undefined || hint.contentType === undefined) return { state: "known", id: null };
  return { state: "known", id: hint.contentType };
}
