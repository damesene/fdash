import { describe, expect, it } from "vitest";
import { createDateFormat } from "./date-format.ts";

/** 2026-12-21 16:42 in Prague (UTC+1). */
const NOW = Date.UTC(2026, 11, 21, 15, 42);
const zone = { timeZone: "Europe/Prague" } as const;

describe("date format", () => {
  it("shows the time alone today and the day with it another day, in the locale given", () => {
    const british = createDateFormat({ dateFormat: "locale", locale: "en-GB", ...zone });
    expect(british.short(Date.UTC(2026, 11, 21, 15, 42), NOW)).toBe("16:42");
    // Just after midnight in Prague is today there, though still yesterday in UTC.
    expect(british.short(Date.UTC(2026, 11, 20, 23, 5), NOW)).toBe("00:05");
    expect(british.short(Date.UTC(2026, 11, 20, 8, 15), NOW)).toBe("20/12, 09:15");
    expect(british.short(Date.UTC(2025, 11, 20, 8, 15), NOW)).toBe("20/12/2025, 09:15");
    const czech = createDateFormat({ dateFormat: "locale", locale: "cs-CZ", ...zone });
    expect(czech.short(Date.UTC(2026, 11, 21, 15, 42), NOW)).toBe("16:42");
    expect(czech.short(Date.UTC(2026, 11, 20, 8, 15), NOW)).toBe("20. 12. 9:15");
    const american = createDateFormat({ dateFormat: "locale", locale: "en-US", ...zone });
    expect(american.short(Date.UTC(2026, 11, 21, 15, 42), NOW)).toBe("4:42 PM");
    expect(american.short(Date.UTC(2026, 11, 20, 8, 15), NOW)).toBe("12/20, 9:15 AM");
  });

  it("uses ISO-like digits when the date format setting says so, also in full", () => {
    const iso = createDateFormat({ dateFormat: "iso", locale: "en-US", ...zone });
    expect(iso.short(Date.UTC(2026, 11, 21, 7, 5), NOW)).toBe("08:05");
    expect(iso.short(Date.UTC(2026, 11, 20, 8, 15), NOW)).toBe("12-20 09:15");
    expect(iso.short(Date.UTC(2025, 0, 2, 23, 30), NOW)).toBe("2025-01-03 00:30");
    expect(iso.full(Date.UTC(2026, 11, 20, 8, 5))).toBe("2026-12-20 09:05");
  });

  it("writes the full date and time in the locale", () => {
    const british = createDateFormat({ dateFormat: "locale", locale: "en-GB", ...zone });
    expect(british.full(Date.UTC(2026, 11, 20, 8, 5))).toBe("20/12/2026, 09:05");
  });
});
