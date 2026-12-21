import { describe, expect, it } from "vitest";
import { NAME_FILTER_VECTORS } from "./name-filter.vectors.ts";
import { matchesNameFilter } from "./name-match.ts";

describe("matchesNameFilter (the client's half)", () => {
  it.each(NAME_FILTER_VECTORS)("%j with the query %j: %s", (name, query, expected) => {
    expect(matchesNameFilter(name, query)).toBe(expected);
  });
});
