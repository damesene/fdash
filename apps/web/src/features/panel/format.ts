/** Sizes, dates and counts for the file list, through `Intl` (brief 11.10). */

const BINARY = ["B", "KiB", "MiB", "GiB", "TiB", "PiB"] as const;
const DECIMAL = ["B", "kB", "MB", "GB", "TB", "PB"] as const;

export interface Formatters {
  readonly size: (bytes: number) => string;
  readonly date: (ms: number) => string;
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
  const dates = new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short" });
  const pad = (value: number) => String(value).padStart(2, "0");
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
    date: (ms) => {
      const date = new Date(ms);
      if (options.dateFormat === "locale") return dates.format(date);
      return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
    },
    count: (value) => whole.format(value),
  };
}
