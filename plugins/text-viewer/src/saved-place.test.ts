import { expect, it } from "vitest";
import { savedByte } from "./saved-place.ts";

it("takes a saved place only when it is one", () => {
  expect(savedByte({ byte: 5_000_000_000 })).toBe(5_000_000_000);
  for (const state of [
    undefined,
    null,
    7,
    "7",
    [7],
    {},
    { offset: 7 },
    { byte: -1 },
    { byte: 1.5 },
    { byte: "7" },
  ])
    expect(savedByte(state)).toBe(0);
});
