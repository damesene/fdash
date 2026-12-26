import { describe, expect, it } from "vitest";
import { localScreenSplits, SCREEN_SPLITS_KEY } from "./local-screen-splits.ts";

function memoryStorage(text?: string) {
  const items = new Map(text === undefined ? [] : [[SCREEN_SPLITS_KEY, text]]);
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
  };
}

describe("the moved borders of described screens", () => {
  it("are there after the page was loaded again, each for its screen", () => {
    const storage = memoryStorage();
    localScreenSplits(storage).set("a/library", 62.5);
    localScreenSplits(storage).set("b/files", 40);
    const later = localScreenSplits(storage);
    expect([later.get("a/library"), later.get("b/files"), later.get("a/other")]).toEqual([
      62.5,
      40,
      undefined,
    ]);
  });

  it("keep what another window changed meanwhile", () => {
    const storage = memoryStorage();
    const [one, two] = [localScreenSplits(storage), localScreenSplits(storage)];
    one.set("a/library", 60);
    two.set("b/files", 40);
    expect(localScreenSplits(storage).get("a/library")).toBe(60);
  });

  it("forget a border that was put back", () => {
    const storage = memoryStorage();
    localScreenSplits(storage).set("a/library", 60);
    localScreenSplits(storage).set("a/library", undefined);
    expect(localScreenSplits(storage).get("a/library")).toBeUndefined();
  });

  it("read nothing from what is no share", () => {
    expect(localScreenSplits(memoryStorage("{")).get("x")).toBeUndefined();
    expect(localScreenSplits(memoryStorage("null")).get("x")).toBeUndefined();
    const splits = localScreenSplits(memoryStorage('{"x":"wide","y":400,"z":30}'));
    expect([splits.get("x"), splits.get("y"), splits.get("z")]).toEqual([undefined, undefined, 30]);
  });

  it("last for the page where nothing can be stored", () => {
    const splits = localScreenSplits(null);
    splits.set("x", 30);
    expect(splits.get("x")).toBe(30);
  });
});
