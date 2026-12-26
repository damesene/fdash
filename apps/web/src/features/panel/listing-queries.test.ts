import type { EntryDto, ListingItem } from "@fdash-app/contracts";
import type { CoreClient } from "@fdash-app/web-core";
import { describe, expect, it } from "vitest";
import { answerListing, listingItems } from "../../test-support/listing.ts";
import { fetchFolder, fetchMatching } from "./listing-queries.ts";

const big = { rootId: "media", segments: ["big"] };
const entry = (name: string): EntryDto => ({
  path: { ...big, segments: [...big.segments, name] },
  displayName: name,
  kind: "file",
  size: 1,
  mtimeMs: 0,
  isHidden: name.startsWith("."),
});

function answering(items: readonly ListingItem[]) {
  const client: Partial<CoreClient> = {
    readListing: async ({ known }, onItem) => answerListing(items, known, onItem),
  };
  return client as CoreClient;
}

describe("fetchFolder", () => {
  const items = listingItems(big, [".git", "a", "b", "c", "d"].map(entry));

  it("joins the parts and tells how many entries have arrived", async () => {
    const counts: number[] = [];
    const listing = await fetchFolder(answering(items), "/media/big", {
      onCount: (count) => counts.push(count),
    });
    expect(listing.rows.map((row) => row.displayName)).toEqual([".git", "a", "b", "c", "d"]);
    expect(listing.rows[1]?.path).toEqual({ rootId: "media", segments: ["big", "a"] });
    expect(counts).toEqual([2, 4, 5]);
  });

  it("answers the listing the client has when the folder is still the same", async () => {
    const client = answering(items);
    const first = await fetchFolder(client, "/media/big");
    expect(await fetchFolder(client, "/media/big", { known: first })).toBe(first);
  });

  it("never takes a part of a folder for the whole", async () => {
    const [start, part, ...rest] = items;
    if (start === undefined || part?.type !== "part") throw new Error("no part");
    const failing: readonly (readonly [readonly ListingItem[], unknown])[] = [
      [[start, part], { kind: "network" }],
      [[], { kind: "network" }],
      [[start, ...rest], { kind: "protocol" }],
      [[start, { ...part, kinds: "f" }, ...rest], { kind: "protocol" }],
      [
        [start, part, { type: "error", error: { code: "IO_ERROR", message: "Disk" } }],
        { kind: "api", code: "IO_ERROR" },
      ],
    ];
    for (const [cut, error] of failing)
      await expect(fetchFolder(answering(cut), "/media/big")).rejects.toMatchObject({ error });
  });
});

/** A core whose page after `cursor` holds one entry and names the cursor `next` gives. */
function pagingCore(next: Readonly<Record<string, string>>) {
  const asked: string[] = [];
  const client: Partial<CoreClient> = {
    listDirectory: async ({ query }) => {
      const at = query.cursor ?? "start";
      // A loop fails the test here instead of hanging it.
      if (asked.length > 10) throw new Error("the listing is read forever");
      asked.push(at);
      const following = next[at];
      const page = { path: big, entries: [entry(at)] };
      return {
        ok: true,
        value:
          following === undefined
            ? { ...page, complete: true }
            : { ...page, complete: false, cursor: following },
      };
    },
  };
  return { client: client as CoreClient, asked };
}

describe("fetchMatching", () => {
  it("joins the pages of what matches", async () => {
    const core = pagingCore({ start: "a", a: "b" });
    const entries = await fetchMatching(core.client, "/media/big", "a");
    expect(entries.map((dto) => dto.displayName)).toEqual(["start", "a", "b"]);
  });

  it("fails when a cursor repeats, at once or after other pages", async () => {
    for (const [next, asked] of [
      [{ start: "a", a: "a" }, ["start", "a"]],
      [{ start: "a", a: "b", b: "a" }, ["start", "a", "b"]],
    ] as const) {
      const core = pagingCore(next);
      await expect(fetchMatching(core.client, "/media/big", "a")).rejects.toMatchObject({
        name: "CoreCallError",
        error: { kind: "api", code: "PLUGIN_ERROR" },
      });
      expect(core.asked).toEqual(asked);
    }
  });
});
