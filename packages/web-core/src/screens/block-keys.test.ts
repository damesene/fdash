import { expect, it } from "vitest";
import { BlockKeys } from "./block-keys.ts";

const grid = (...ids: string[]) => ({ kind: "fields" as const, ids });

it("keeps the key of a run of fields when one comes before the others", () => {
  const keys = new BlockKeys();
  const [before] = keys.keysOf([grid("b", "c")]);
  expect(keys.keysOf([grid("a", "b", "c")])).toEqual([before]);
  expect(keys.keysOf([grid("a", "b")])).toEqual([before]);
});

it("gives two parts of a run that was one different keys", () => {
  const keys = new BlockKeys();
  const [before] = keys.keysOf([grid("a", "b")]);
  const after = keys.keysOf([grid("a"), { kind: "one", id: "x", fills: false }, grid("b")]);
  expect(after[0]).toBe(before);
  expect(new Set(after).size).toBe(3);
});
