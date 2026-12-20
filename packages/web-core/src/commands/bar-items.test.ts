import { describe, expect, it } from "vitest";
import { FUNCTION_KEY_ENTRIES, functionKeyItems, HEADER_ENTRIES, headerItems } from "./bar-items.ts";

describe("bar items", () => {
  it("lists the header's commands in order with their enablement", () => {
    const items = headerItems((id) => id !== "settings.open");
    expect(items.map((item) => item.commandId)).toEqual(["file.upload", "settings.open"]);
    expect(items.map((item) => item.enabled)).toEqual([true, false]);
    expect(items[0]?.labelKey).toBe("app.upload");
  });

  it("offers neither bookmarks nor jobs: the path rows and the corner do (owner decision 2026-12-20)", () => {
    const ids = headerItems(() => true).map((item) => item.commandId);
    expect(ids).not.toContain("bookmarks.show");
    expect(ids).not.toContain("jobs.toggle");
  });

  it("lists the function keys in order with their enablement", () => {
    const items = functionKeyItems((id) => id === "entry.copy");
    expect(items.map((item) => item.commandId)).toEqual(FUNCTION_KEY_ENTRIES.map((entry) => entry.commandId));
    expect(items.filter((item) => item.enabled).map((item) => item.commandId)).toEqual(["entry.copy"]);
  });

  it("has no duplicates", () => {
    for (const entries of [HEADER_ENTRIES, FUNCTION_KEY_ENTRIES]) {
      expect(new Set(entries.map((entry) => entry.commandId)).size).toBe(entries.length);
    }
  });
});
