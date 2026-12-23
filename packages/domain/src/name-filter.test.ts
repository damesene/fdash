import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { matchesNameFilter } from "./name-filter.ts";
import { NAME_FILTER_VECTORS } from "./name-filter.vectors.ts";

describe("matchesNameFilter", () => {
  it.each(NAME_FILTER_VECTORS)("%j with the query %j: %s", (name, query, expected) => {
    expect(matchesNameFilter(name, query)).toBe(expected);
  });

  it("finds a name by any run of its characters when the query has no white space", async () => {
    const name = fc.string({ unit: "grapheme-composite", minLength: 1 }).filter((text) => !/\s/u.test(text));
    await fc.assert(
      fc.property(name, fc.nat(), fc.nat(), (text, a, b) => {
        const chars = [...text];
        const from = a % chars.length;
        const query = chars.slice(from, from + 1 + (b % (chars.length - from))).join("");
        expect(matchesNameFilter(text, query)).toBe(true);
      }),
    );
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
