/** Sizes, dates and counts for the file list and the jobs list, through `Intl` (brief 11.10). */
import { createDateFormat } from "@fdash-app/web-core";

const BINARY = ["B", "KiB", "MiB", "GiB", "TiB", "PiB"] as const;
const DECIMAL = ["B", "kB", "MB", "GB", "TB", "PB"] as const;

export interface Formatters {
  readonly size: (bytes: number) => string;
  readonly date: (ms: number) => string;
  /** The short form of the jobs list: the time alone today, else the day too (web-core `createDateFormat`). */
  readonly shortDate: (ms: number, now: number) => string;
  readonly count: (value: number) => string;
}

/**
 * Formatters for one set of preferences. `Intl` objects are costly to build, so they are made once
 * here and reused for every row. `locale` undefined means the browser's locale.
 */
export function createFormatters(
  options: { readonly sizeFormat: "binary" | "decimal"; readonly dateFormat: "locale" | "iso" },
  locale?: string,
): Formatters {
  const base = options.sizeFormat === "binary" ? 1024 : 1000;
  const units = options.sizeFormat === "binary" ? BINARY : DECIMAL;
  const whole = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 });
  const oneDecimal = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  const dates = createDateFormat({
    dateFormat: options.dateFormat,
    ...(locale === undefined ? {} : { locale }),
  });
  return {
    size: (bytes) => {
      let value = bytes;
      let unit = 0;
      while (value >= base && unit < units.length - 1) {
        value /= base;
        unit += 1;
      }
      const number = (unit > 0 && value < 10 ? oneDecimal : whole).format(value);
      return `${number} ${units[unit] ?? "B"}`;
    },
    date: dates.full,
    shortDate: dates.short,
    count: (value) => whole.format(value),
  };
}
