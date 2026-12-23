import type { Row } from "@fdash-app/web-core";
import { describe, expect, it } from "vitest";
import { type RowTexts, rowDescription } from "./row-description.ts";

const texts: RowTexts = {
  readOnly: "read-only",
  parent: "Parent folder",
  folder: (count, formatted) => (count === undefined ? "Folder" : `Folder, ${formatted} items`),
};

const row = (overrides: Partial<Row>): Row => ({
  name: { bytes: "eA==" },
  displayName: "x",
  kind: "file",
  mtimeMs: 0,
  isHidden: false,
  path: { rootId: "r", segments: [] },
  readOnly: false,
  ...overrides,
});

describe("rowDescription (m6-accessibility item 11)", () => {
  it("reads a file's size and date after its name", () => {
    expect(rowDescription(row({}), { size: "1.2 KB", modified: "2026-12-23 10:00", count: "" }, texts)).toBe(
      "1.2 KB, 2026-12-23 10:00",
    );
  });

  it("reads a folder with its item count, or without it when unknown", () => {
    const cells = { size: "", modified: "2026-12-23 10:00", count: "3" };
    expect(rowDescription(row({ kind: "directory", childCount: 3 }), cells, texts)).toBe(
      "Folder, 3 items, 2026-12-23 10:00",
    );
    expect(rowDescription(row({ kind: "directory" }), { ...cells, count: "" }, texts)).toBe(
      "Folder, 2026-12-23 10:00",
    );
  });

  it("starts a read-only root with read-only and is empty without anything to read", () => {
    expect(
      rowDescription(row({ kind: "root", readOnly: true }), { size: "", modified: "", count: "" }, texts),
    ).toBe("read-only");
    expect(rowDescription(row({ kind: "root" }), { size: "", modified: "", count: "" }, texts)).toBe("");
  });
});
