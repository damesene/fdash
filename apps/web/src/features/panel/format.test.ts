import { describe, expect, it } from "vitest";
import { formatDate, formatSize } from "./format.ts";

describe("formatting", () => {
  it("formats sizes in binary or decimal units", () => {
    expect(formatSize(0, "binary", "en")).toBe("0 B");
    expect(formatSize(1536, "binary", "en")).toBe("1.5 KiB");
    expect(formatSize(1536, "decimal", "en")).toBe("1.5 kB");
    expect(formatSize(5 * 1024 ** 3, "binary", "en")).toBe("5 GiB");
  });

  it("formats dates as ISO 8601 in local time", () => {
    const local = new Date(2026, 11, 20, 9, 5).getTime();
    expect(formatDate(local, "iso", "en")).toBe("2026-12-20 09:05");
  });
});
