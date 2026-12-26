import type { EntryDto, ListingItem, VfsPathDto } from "@fdash-app/contracts";

const LETTERS = { file: "f", directory: "d", symlink: "s", other: "o" } as const;

/** What the core answers for a folder with these entries (ADR-0057), in parts of `partSize`. */
export function listingItems(folder: VfsPathDto, entries: readonly EntryDto[], partSize = 2): ListingItem[] {
  const items: ListingItem[] = [{ type: "start", path: folder }];
  for (let from = 0; from < entries.length; from += partSize) {
    const part = entries.slice(from, from + partSize);
    items.push({
      type: "part",
      names: part.map((entry) => entry.path.segments.at(-1) ?? ""),
      kinds: part.map((entry) => LETTERS[entry.kind]).join(""),
      sizes: part.map((entry) => entry.size ?? null),
      times: part.map((entry) => entry.mtimeMs),
      hidden: part.flatMap((entry, at) => (entry.isHidden ? [at] : [])),
    });
  }
  const tag = `${entries.length}-${entries.map((entry) => entry.displayName.replace(/\W/g, "_")).join("-")}`;
  return [...items, { type: "end", count: entries.length, tag: tag.slice(0, 64) }];
}

/** Gives a reader what the core answers for `items`, which end with an `end`, when the client knows `known`. */
export function answerListing(
  items: readonly ListingItem[],
  known: string | undefined,
  onItem: (item: ListingItem) => void,
): { readonly ok: true; readonly value: null } {
  const end = items.at(-1);
  const answer: readonly ListingItem[] =
    end?.type === "end" && end.tag === known ? [{ type: "same", tag: end.tag }] : items;
  for (const item of answer) onItem(item);
  return { ok: true, value: null };
}
