/** Text of any file made fit to be shown: control characters as their pictures, so a binary file is harmless text. */

/** C0 controls other than tab and line feed, and DEL. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: finding them is what this is for.
const CONTROLS = /[\0-\x08\x0b-\x1f\x7f]/g;

const picture = (control: string) => {
  const code = control.charCodeAt(0);
  return String.fromCharCode(code === 0x7f ? 0x2421 : 0x2400 + code);
};

/** Each control character as its picture (`U+2400` + code, `U+2421` for DEL), so the length stays. */
export function showControls(text: string): string {
  return text.replace(CONTROLS, picture);
}

/** Whether the start of a file is binary: a NUL byte, or more than one in ten bytes a control. */
export function looksBinary(start: Uint8Array): boolean {
  let controls = 0;
  for (const byte of start) {
    if (byte === 0) return true;
    if ((byte < 0x09 || (byte > 0x0d && byte < 0x20)) && byte !== 0x1b) controls += 1;
  }
  return start.length > 0 && controls * 10 > start.length;
}

const sizeFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
const UNITS = ["B", "KiB", "MiB", "GiB", "TiB"];

/** A number of bytes for people. */
export function sizeText(bytes: number): string {
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${sizeFormat.format(value)} ${UNITS[unit] ?? "B"}`;
}
