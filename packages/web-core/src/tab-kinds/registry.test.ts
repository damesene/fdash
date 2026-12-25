import { describe, expect, it } from "vitest";
import { FOLDER_KIND } from "./folder/folder-kind.ts";
import { kindOf, TAB_KINDS, tabKinds } from "./registry.ts";

describe("the registry of tab kinds", () => {
  it("answers a tab's kind and refuses one it does not know", () => {
    expect(kindOf({ kindId: FOLDER_KIND.id })).toBe(FOLDER_KIND);
    expect(() => kindOf({ kindId: "nothing" })).toThrow("Unknown tab kind 'nothing'");
  });

  it("holds every kind under its own id and refuses the same id twice", () => {
    for (const [id, kind] of TAB_KINDS) expect(kind.id).toBe(id);
    expect(() => tabKinds([FOLDER_KIND, { ...FOLDER_KIND }])).toThrow("same id");
  });
});
