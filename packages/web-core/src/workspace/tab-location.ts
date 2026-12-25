/**
 * Where a tab is: a folder or the roots overview, and the names of entries, with their exact
 * comparison. The base of the workspace model and of the tab kinds; it depends on neither.
 */
import type { PathSegmentDto, VfsPathDto } from "@fdash-app/contracts";

/** A folder shown in a tab (also inside a mounted archive); `null` is the roots overview. */
export type TabLocation = VfsPathDto | null;

/** An entry name as the core sends it: text, or raw bytes for names that are not valid UTF-8. */
export type EntryNameDto = PathSegmentDto;

/** Exact comparison of two names (no normalisation; bytes and text never equal). */
export function sameName(a: EntryNameDto, b: EntryNameDto): boolean {
  return typeof a === "string" || typeof b === "string" ? a === b : a.bytes === b.bytes;
}

/** Exact comparison of two locations (same root, mount chain and names). */
export function sameLocation(a: TabLocation, b: TabLocation): boolean {
  if (a === null || b === null) return a === b;
  if (a.rootId !== b.rootId || a.segments.length !== b.segments.length) return false;
  if (!a.segments.every((segment, index) => sameNameAt(segment, b.segments[index]))) return false;
  if (a.mount === undefined || b.mount === undefined) return a.mount === b.mount;
  return a.mount.providerId === b.mount.providerId && sameLocation(a.mount.source, b.mount.source);
}

function sameNameAt(a: EntryNameDto, b: EntryNameDto | undefined): boolean {
  return b !== undefined && sameName(a, b);
}

/**
 * The folder holding a mounted archive and the archive's name, from the mount's `source` (the
 * archive file): one step up from an archive's root (Go up, the breadcrumb trail).
 */
export function archiveHolder(source: VfsPathDto): {
  readonly folder: VfsPathDto;
  readonly archive: EntryNameDto | null;
} {
  return {
    folder: { ...source, segments: source.segments.slice(0, -1) },
    archive: source.segments.at(-1) ?? null,
  };
}
