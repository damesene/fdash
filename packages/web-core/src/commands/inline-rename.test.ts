import { describe, expect, it } from "vitest";
import { renameUi } from "./inline-rename.ts";

describe("renameUi", () => {
  it("edits inline on fine input and in the dialog on coarse or unknown input", () => {
    expect(renameUi("fine")).toBe("inline");
    expect(renameUi("coarse")).toBe("dialog");
    expect(renameUi(undefined)).toBe("dialog");
  });
});
