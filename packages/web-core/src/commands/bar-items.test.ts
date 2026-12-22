import { describe, expect, it } from "vitest";
import { FUNCTION_KEY_ENTRIES, functionKeyItems } from "./bar-items.ts";

describe("bar items", () => {
  it("lists the function keys in order with their enablement", () => {
    const items = functionKeyItems((id) => id === "entry.copy");
    expect(items.map((item) => item.commandId)).toEqual(FUNCTION_KEY_ENTRIES.map((entry) => entry.commandId));
    expect(items.filter((item) => item.enabled).map((item) => item.commandId)).toEqual(["entry.copy"]);
  });

  it("has no duplicates", () => {
    const ids = FUNCTION_KEY_ENTRIES.map((entry) => entry.commandId);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
