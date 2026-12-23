import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { NAME_FILTER_VECTORS } from "./name-filter.vectors.ts";
import { matchesNameFilter } from "./name-match.ts";

describe("matchesNameFilter (the client's half)", () => {
  it.each(NAME_FILTER_VECTORS)("%j with the query %j: %s", (name, query, expected) => {
    expect(matchesNameFilter(name, query)).toBe(expected);
  });

  it("decides ASCII names on its fast path exactly as on the Unicode path", async () => {
    // A trailing no-break space sends a name down the Unicode path without changing its words or
    // matches: it is no letter, digit or mark, and no ASCII query contains it.
    const ascii = fc.string({ unit: fc.constantFrom(..."aAbBzZ09 -_.xMLH"), maxLength: 12 });
    await fc.assert(
      fc.property(ascii, ascii, (name, query) => {
        expect(matchesNameFilter(name, query)).toBe(matchesNameFilter(`${name}\u00a0`, query));
      }),
      { numRuns: 2_000 },
    );
  });
});
