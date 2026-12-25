/**
 * What a panel shows of a listing (brief 11.6, G46): hidden entries filtered, folders first, then
 * sorted by the tab's sort key. Names are compared by `displayName` with an `Intl.Collator`, ties
 * by the exact name, so names that are not valid UTF-8 sort and filter like any other name and the
 * order is total. A folder's view starts with its parent row (`..`, owner decision 2026-12-20),
 * whatever the sort. Cursor moves, ranges and the type-to-filter narrowing work on this view.
 */
import type { EntryDto, RootDto, VfsPathDto } from "@fdash-app/contracts";
import { type EntryNameDto, type SortSpec, sameName } from "../workspace/workspace-state.ts";
import { PARENT_ROW_NAME } from "./parent-row-name.ts";

/**
 * One row of a panel: an entry of a folder, a root in the roots overview, or the parent row first
 * in a folder (`kind: "parent"`). `name` identifies the row for the cursor and the selection (a
 * root's id in the overview, `..` for the parent row, which is never selected).
 */
export interface Row {
  readonly name: EntryNameDto;
  readonly displayName: string;
  /**
   * Describes the row beside its name (the volume name of a drive): drawn after the name as secondary text and
   * found by the filter, but never part of the name, so tabs, paths and sorting do not know it.
   */
  readonly secondary?: string | undefined;
  readonly kind: "root" | "parent" | EntryDto["kind"];
  readonly size?: number | undefined;
  readonly mtimeMs: number;
  readonly isHidden: boolean;
  /**
   * Where the row leads: the entry's or the root's path. The parent row holds the folder shown;
   * opening it goes to that folder's parent (`navigate.parent`).
   */
  readonly path: VfsPathDto;
  /** A root that cannot be written (entries: always false; their root decides). */
  readonly readOnly: boolean;
  /** Direct children of a folder, when the listing counted them (absent: unknown). */
  readonly childCount?: number | undefined;
}

export function entryRows(entries: readonly EntryDto[]): readonly Row[] {
  return entries.map((entry) => ({
    name: lastSegment(entry.path),
    displayName: entry.displayName,
    kind: entry.kind,
    size: entry.size,
    mtimeMs: entry.mtimeMs,
    isHidden: entry.isHidden,
    path: entry.path,
    readOnly: false,
    ...(entry.childCount === undefined ? {} : { childCount: entry.childCount }),
  }));
}

export function rootRows(roots: readonly RootDto[]): readonly Row[] {
  return roots.map((root) => ({
    name: root.path.rootId,
    displayName: root.label,
    secondary: root.volumeName,
    kind: "root",
    mtimeMs: 0,
    isHidden: false,
    path: root.path,
    readOnly: !root.capabilities.writable,
  }));
}

/**
 * The parent row of a folder's view: shown as `..`, it opens the parent folder (the roots overview
 * from a root, the folder holding the archive from a mount's root).
 */
function parentRow(location: VfsPathDto): Row {
  return {
    name: PARENT_ROW_NAME,
    displayName: "..",
    kind: "parent",
    mtimeMs: 0,
    isHidden: false,
    path: location,
    readOnly: false,
  };
}

/** A view with the parent row first when it shows a folder (`null`: the roots overview has none). */
export function withParentRow(view: readonly Row[], location: VfsPathDto | null): readonly Row[] {
  return location === null ? view : [parentRow(location), ...view];
}

export function isParentRow(row: Row): boolean {
  return row.kind === "parent";
}

/** The row of an entry of the folder. */
export interface EntryRow extends Row {
  readonly kind: EntryDto["kind"];
}

/** Rows an action can apply to and a selection can hold: entries, never roots or the parent row. */
export function isEntryRow(row: Row): row is EntryRow {
  return row.kind !== "root" && row.kind !== "parent";
}

/** The rows a view counts (the status line's items): all but the parent row. */
export function itemCount(view: readonly Row[]): number {
  return view.filter((row) => !isParentRow(row)).length;
}

/** The text a filter looks in: the name and what describes it, as the row shows them. */
export function rowText(row: Row): string {
  return row.secondary === undefined ? row.displayName : `${row.displayName} ${row.secondary}`;
}

/** Rows that open as folders: roots and directories (links are resolved by opening them). */
export function isFolder(row: Row): boolean {
  return row.kind === "root" || row.kind === "directory";
}

export interface ViewOptions {
  readonly sort: SortSpec;
  readonly showHidden: boolean;
  readonly collator: Intl.Collator;
}

function lastSegment(path: VfsPathDto): EntryNameDto {
  const name = path.segments.at(-1);
  if (name === undefined) throw new Error("An entry path has at least one segment");
  return name;
}

/** The extension shown and sorted on: after the last dot, not for folders or names like `.bashrc`. */
export function extensionOf(entry: Row): string {
  if (isFolder(entry)) return "";
  const dot = entry.displayName.lastIndexOf(".");
  return dot <= 0 ? "" : entry.displayName.slice(dot + 1);
}

/** A collator for names: numeric (`file2` before `file10`), case and accents as minor differences. */
export function nameCollator(locale: string): Intl.Collator {
  return new Intl.Collator(locale, { numeric: true, sensitivity: "variant" });
}

/** Entries in view order (hidden ones filtered); {@link withParentRow} adds the parent row. */
export function viewEntries(entries: readonly Row[], options: ViewOptions): readonly Row[] {
  const visible = options.showHidden ? [...entries] : entries.filter((entry) => !entry.isHidden);
  const byName = (a: Row, b: Row) =>
    options.collator.compare(a.displayName, b.displayName) || exactOrder(a.name, b.name);
  const byKey = keyComparator(options.sort.key, options.collator, visible);
  const direction = options.sort.dir === "asc" ? 1 : -1;
  return visible.sort((a, b) => {
    const folders = Number(isFolder(b)) - Number(isFolder(a));
    if (folders !== 0) return folders;
    return direction * (byKey(a, b) || byName(a, b));
  });
}

function keyComparator(
  key: SortSpec["key"],
  collator: Intl.Collator,
  rows: readonly Row[],
): (a: Row, b: Row) => number {
  switch (key) {
    case "name":
      return () => 0;
    case "ext": {
      // Each extension once, not twice per comparison (a sort compares n log n times).
      const extensions = new Map(rows.map((row) => [row, extensionOf(row)]));
      return (a, b) => {
        const extA = extensions.get(a) ?? "";
        const extB = extensions.get(b) ?? "";
        return extA === extB ? 0 : collator.compare(extA, extB);
      };
    }
    case "size":
      return (a, b) => (a.size ?? -1) - (b.size ?? -1);
    case "mtime":
      return (a, b) => a.mtimeMs - b.mtimeMs;
  }
}

/** A string equal for equal names only (text and bytes never collide): for sets and maps. */
export function nameKey(name: EntryNameDto): string {
  return typeof name === "string" ? `t${name}` : `b${name.bytes}`;
}

/** A total order on names: text before bytes, then code units or base64 text. */
function exactOrder(a: EntryNameDto, b: EntryNameDto): number {
  const keyA = nameKey(a);
  const keyB = nameKey(b);
  return keyA < keyB ? -1 : keyA > keyB ? 1 : 0;
}

/** Index of the entry named `name`, or -1. */
export function indexOfName(view: readonly Row[], name: EntryNameDto | null): number {
  return name === null ? -1 : view.findIndex((entry) => sameName(entry.name, name));
}

export type CursorMove = { readonly by: number } | { readonly to: "first" | "last" };

/**
 * The index of the cursor row: the named row, else (not set yet, or the entry vanished) the first
 * row after the parent row, the parent row only when it is the only one. -1 for an empty view.
 */
export function cursorIndex(view: readonly Row[], cursor: EntryNameDto | null): number {
  const index = indexOfName(view, cursor);
  if (index !== -1 || view.length === 0) return index;
  return view[0] !== undefined && isParentRow(view[0]) && view.length > 1 ? 1 : 0;
}

/**
 * Where the cursor goes. A cursor not in the view counts as being where {@link cursorIndex} puts
 * it, which is where the panel shows it. Moves stop at the ends: Home goes to the parent row.
 * `null` for an empty view.
 */
export function moveCursor(
  view: readonly Row[],
  cursor: EntryNameDto | null,
  move: CursorMove,
): EntryNameDto | null {
  if (view.length === 0) return null;
  const current = cursorIndex(view, cursor);
  const target =
    "to" in move
      ? move.to === "first"
        ? 0
        : view.length - 1
      : Math.min(view.length - 1, Math.max(0, current + move.by));
  return view[target]?.name ?? null;
}

/** The row the cursor is on ({@link cursorIndex}). */
export function cursorRow(view: readonly Row[], cursor: EntryNameDto | null): Row | undefined {
  return view[cursorIndex(view, cursor)];
}

/** Names from `from` to `to` inclusive, in view order, without the parent row (Shift selections). */
export function rangeNames(
  view: readonly Row[],
  from: EntryNameDto | null,
  to: EntryNameDto,
): EntryNameDto[] {
  const end = indexOfName(view, to);
  if (end === -1) return [];
  const startIndex = indexOfName(view, from);
  const start = startIndex === -1 ? end : startIndex;
  return view
    .slice(Math.min(start, end), Math.max(start, end) + 1)
    .filter((row) => !isParentRow(row))
    .map((row) => row.name);
}

/** Selected entries in view order with their total size (folders count as 0). */
export function selectionSummary(
  view: readonly Row[],
  selection: readonly EntryNameDto[],
): { readonly count: number; readonly bytes: number } {
  const selected = new Set(selection.map(nameKey));
  let count = 0;
  let bytes = 0;
  for (const entry of view) {
    if (isParentRow(entry) || !selected.has(nameKey(entry.name))) continue;
    count += 1;
    bytes += entry.kind === "file" ? (entry.size ?? 0) : 0;
  }
  return { count, bytes };
}
