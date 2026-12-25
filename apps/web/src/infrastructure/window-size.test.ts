import { describe, expect, it } from "vitest";
import { lastWindowSize, rememberWindowSize, WINDOW_SIZE_KEY } from "./window-size.ts";

function storage() {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  };
}

describe("the size of a window for a tab", () => {
  it("is the last one of this device", () => {
    const store = storage();
    rememberWindowSize({ width: 640, height: 480 }, store);
    expect(lastWindowSize(store)).toEqual({ width: 640, height: 480 });
  });

  it("is the default one when nothing usable is stored or the storage is blocked", () => {
    const usual = lastWindowSize(storage());
    for (const stored of [
      "{",
      "null",
      '{"width":640}',
      '{"width":10,"height":480}',
      '{"width":"9,left=0"}',
    ]) {
      const store = storage();
      store.values.set(WINDOW_SIZE_KEY, stored);
      expect(lastWindowSize(store), stored).toEqual(usual);
    }
    expect(lastWindowSize(null)).toEqual(usual);
  });
});
