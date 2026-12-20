import { describe, expect, it } from "vitest";
import { createFormatters } from "./format.ts";

describe("formatting", () => {
  it("formats sizes in binary or decimal units", () => {
    const binary = createFormatters({ sizeFormat: "binary", dateFormat: "iso" }, "en");
    const decimal = createFormatters({ sizeFormat: "decimal", dateFormat: "iso" }, "en");
    expect(binary.size(0)).toBe("0 B");
    expect(binary.size(1536)).toBe("1.5 KiB");
    expect(decimal.size(1536)).toBe("1.5 kB");
    expect(binary.size(5 * 1024 ** 3)).toBe("5 GiB");
    expect(binary.size(1023)).toBe("1,023 B");
  });

  it("formats dates as ISO 8601 in local time, and counts with grouping", () => {
    const formats = createFormatters({ sizeFormat: "binary", dateFormat: "iso" }, "en");
    expect(formats.date(new Date(2026, 11, 20, 9, 5).getTime())).toBe("2026-12-20 09:05");
    expect(formats.count(10000)).toBe("10,000");
  });
});
