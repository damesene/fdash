import {
  type EntryDto,
  encodeQuery,
  type ListingItem,
  ListingItemSchema,
  type ListingPart,
  type VfsPathDto,
} from "@fdash-app/contracts";
import { expect } from "vitest";
import type { TestedCore } from "./core.ts";

/** Asks `GET /fs/list/parts`. */
export const askParts = (core: TestedCore, path: string, more: Readonly<Record<string, string>> = {}) =>
  core.request(`/fs/list/parts${encodeQuery({ path, ...more })}`);

/** The lines of an answer, each checked. */
export async function listingItems(response: Response): Promise<readonly ListingItem[]> {
  const text = await response.text();
  expect(response.status, text).toBe(200);
  expect(text.endsWith("\n")).toBe(true);
  return text
    .trimEnd()
    .split("\n")
    .map((line) => ListingItemSchema.parse(JSON.parse(line)));
}

const KINDS = new Map<string, EntryDto["kind"]>([
  ["f", "file"],
  ["d", "directory"],
  ["s", "symlink"],
  ["o", "other"],
]);

/** The entries of a part as the listing in one piece has them. */
function entriesOf(folder: VfsPathDto, part: ListingPart): EntryDto[] {
  for (const column of [part.kinds, part.sizes, part.times, part.modes ?? part.names])
    expect(column).toHaveLength(part.names.length);
  const at = <T extends { readonly at: number }>(few: readonly T[] | undefined, index: number) =>
    few?.find((item) => item.at === index);
  return part.names.map((name, index): EntryDto => {
    const kind = KINDS.get(part.kinds.charAt(index));
    const mtimeMs = part.times[index];
    if (kind === undefined || mtimeMs === undefined) throw new Error("A column is too short");
    const size = part.sizes[index] ?? undefined;
    const mode = part.modes?.[index];
    const target = at(part.targets, index)?.path;
    const childCount = at(part.childCounts, index)?.count;
    return {
      path: { ...folder, segments: [...folder.segments, name] },
      displayName: at(part.displayNames, index)?.name ?? (typeof name === "string" ? name : ""),
      kind,
      mtimeMs,
      isHidden: part.hidden?.includes(index) ?? false,
      ...(size === undefined ? {} : { size }),
      ...(mode === undefined ? {} : { mode }),
      ...(kind === "symlink" ? { symlink: target === undefined ? {} : { target } } : {}),
      ...(childCount === undefined ? {} : { childCount }),
    };
  });
}

/** A whole listing from its lines: the entries, how many parts they came in, and its tag. */
export function wholeListing(items: readonly ListingItem[]) {
  const [start, ...rest] = items;
  const end = rest.pop();
  if (start?.type !== "start" || end?.type !== "end")
    throw new Error(`Not a whole listing: ${items.length} lines`);
  const entries = rest.flatMap((item) => {
    if (item.type !== "part") throw new Error(`A line of the type '${item.type}' between the parts`);
    return entriesOf(start.path, item);
  });
  expect(end.count).toBe(entries.length);
  return { path: start.path, entries, parts: rest.length, tag: end.tag };
}
