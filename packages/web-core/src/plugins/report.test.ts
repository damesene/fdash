import { describe, expect, it } from "vitest";
import { reportCells, reportTsv } from "./report.ts";

const report = {
  title: "SHA-256",
  columns: [
    { id: "name", title: "Name", kind: "text" as const },
    { id: "size", title: "Size", kind: "number" as const },
    { id: "at", title: "Date", kind: "date" as const },
  ],
  rows: [
    { name: "a\tb.txt", size: 3, at: 0 },
    { name: "c.txt", size: null },
  ],
};

describe("plugin reports", () => {
  it("turns cells into texts, empty for missing ones", () => {
    expect(reportCells(report)).toEqual([
      { name: "a\tb.txt", size: "3", at: "1970-01-01T00:00:00.000Z" },
      { name: "c.txt", size: "", at: "" },
    ]);
  });

  it("copies as tab-separated text with a header line", () => {
    expect(reportTsv(report)).toBe("Name\tSize\tDate\na b.txt\t3\t1970-01-01T00:00:00.000Z\nc.txt\t\t\n");
  });
});
