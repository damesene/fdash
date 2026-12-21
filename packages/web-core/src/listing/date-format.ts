/**
 * Dates as the app shows them (brief 11.10), through `Intl`: the file list's modification time in
 * full, and the short form of the jobs list (owner decision 2026-12-21): the time alone for today,
 * the day and month with the time otherwise, the year too when it is another year. The setting
 * "Date format" chooses the browser's locale (`locale`) or ISO-like digits (`iso`).
 */

export interface DateFormatOptions {
  readonly dateFormat: "locale" | "iso";
  /** Undefined: the browser's locale. */
  readonly locale?: string;
  /** Undefined: the browser's time zone (tests pass one, so "today" does not depend on the host). */
  readonly timeZone?: string;
}

export interface DateFormat {
  /** Date and time in full ("20/12/2026, 09:15", "2026-12-20 09:15"). */
  readonly full: (ms: number) => string;
  /** The short form relative to `now`: "16:42" today, "20/12, 09:15" another day this year. */
  readonly short: (ms: number, now: number) => string;
}

interface Parts {
  readonly year: string;
  readonly month: string;
  readonly day: string;
  readonly hour: string;
  readonly minute: string;
}

/**
 * The formatters for one set of options. `Intl` objects are costly to build, so they are made
 * once here and reused for every row.
 */
export function createDateFormat(options: DateFormatOptions): DateFormat {
  const zone = options.timeZone === undefined ? {} : { timeZone: options.timeZone };
  const make = (format: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(options.locale, { ...format, ...zone });
  const full = make({ dateStyle: "short", timeStyle: "short" });
  // The locale's own short time ("16:42", "4:42 PM"); the forms with a day write the hour the same
  // way, two digits where the locale's short time has them ("09:15" in en-GB, "9:15" in cs).
  const time = make({ timeStyle: "short" });
  const morning = new Intl.DateTimeFormat(options.locale, {
    timeStyle: "short",
    timeZone: "UTC",
  }).formatToParts(Date.UTC(2026, 0, 1, 8, 5));
  const hour = morning.find((part) => part.type === "hour")?.value.length === 2 ? "2-digit" : "numeric";
  const dayTime = make({ day: "numeric", month: "numeric", hour, minute: "2-digit" });
  const yearDayTime = make({ year: "numeric", day: "numeric", month: "numeric", hour, minute: "2-digit" });
  // Calendar parts in the chosen zone, digits only, for "today" and the ISO-like form.
  const digits = new Intl.DateTimeFormat("en-US", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    ...zone,
  });
  const parts = (ms: number): Parts => {
    const found: Record<string, string> = {};
    for (const part of digits.formatToParts(new Date(ms))) found[part.type] = part.value;
    return {
      year: found.year ?? "",
      month: found.month ?? "",
      day: found.day ?? "",
      hour: found.hour ?? "",
      minute: found.minute ?? "",
    };
  };
  const iso = options.dateFormat === "iso";
  return {
    full: (ms) => {
      if (!iso) return full.format(ms);
      const at = parts(ms);
      return `${at.year}-${at.month}-${at.day} ${at.hour}:${at.minute}`;
    },
    short: (ms, now) => {
      const at = parts(ms);
      const today = parts(now);
      const sameYear = at.year === today.year;
      const sameDay = sameYear && at.month === today.month && at.day === today.day;
      if (iso) {
        const clock = `${at.hour}:${at.minute}`;
        if (sameDay) return clock;
        return sameYear ? `${at.month}-${at.day} ${clock}` : `${at.year}-${at.month}-${at.day} ${clock}`;
      }
      if (sameDay) return time.format(ms);
      return (sameYear ? dayTime : yearDayTime).format(ms);
    },
  };
}
