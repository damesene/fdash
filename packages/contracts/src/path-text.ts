import type { PathSegmentDto, VfsPathDto } from "./common.ts";

/**
 * The text form of a path for URLs and display (`/media/Movies/Alien%3A ...`, in a mount
 * `/media/a.zip//acme-zip.zip:/x`), from its wire form. It equals the domain's `VfsPath.toString()` for every valid path (a property test in
 * `adapters-node` holds them together), so clients without the domain build the same URLs the
 * server parses. Names that are not valid UTF-8 keep their raw bytes as `%XX`.
 */
export function formatPathText(path: VfsPathDto): string {
  if (path.mount === undefined) {
    return `/${path.rootId}${path.segments.map((segment) => `/${formatSegmentText(segment)}`).join("")}`;
  }
  const mountRoot = `${formatPathText(path.mount.source)}//${path.mount.providerId}`;
  return `${mountRoot}:/${path.segments.map(formatSegmentText).join("/")}`;
}

/** The text form of the roots overview, which is not a path: what the path bar shows there. */
export const ROOTS_TEXT = "/";

/** One name in the text form: `%`, `/`, `:`, control characters and invalid bytes are escaped. */
export function formatSegmentText(segment: PathSegmentDto): string {
  return renderSegment(segment, percent, escapeChar);
}

/**
 * A name for display, as the server's `displayName`: Unicode as is, bytes that are not valid UTF-8
 * as `\xNN`. Never parse it back; use the segment itself.
 */
export function formatSegmentDisplay(segment: PathSegmentDto): string {
  return renderSegment(
    segment,
    (byte) => `\\x${byte.toString(16).toUpperCase().padStart(2, "0")}`,
    (char) => char,
  );
}

function renderSegment(
  segment: PathSegmentDto,
  invalidByte: (byte: number) => string,
  validChar: (char: string) => string,
): string {
  let text = "";
  if (typeof segment === "string") {
    for (const char of segment) text += validChar(char);
    return text;
  }
  const bytes = base64Bytes(segment.bytes);
  let index = 0;
  while (index < bytes.length) {
    const length = validSequenceLength(bytes, index);
    if (length === 0) {
      text += invalidByte(bytes[index] ?? 0);
      index += 1;
      continue;
    }
    const first = bytes[index] ?? 0;
    let codePoint = length === 1 ? first : first & (0xff >> (length + 1));
    for (let offset = 1; offset < length; offset += 1) {
      codePoint = (codePoint << 6) | ((bytes[index + offset] ?? 0) & 0x3f);
    }
    text += validChar(String.fromCodePoint(codePoint));
    index += length;
  }
  return text;
}

function escapeChar(char: string): string {
  const code = char.codePointAt(0) ?? 0;
  return char === "%" || char === "/" || char === ":" || code < 0x20 || code === 0x7f ? percent(code) : char;
}

function percent(byte: number): string {
  return `%${byte.toString(16).toUpperCase().padStart(2, "0")}`;
}

const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** Standard base64 to bytes (the schema already checked the alphabet and padding). */
function base64Bytes(base64: string): Uint8Array {
  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const char of base64) {
    if (char === "=") break;
    buffer = (buffer << 6) | BASE64.indexOf(char);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
    }
  }
  return Uint8Array.from(bytes);
}

/** Length of the well-formed UTF-8 sequence at `index` (Unicode table 3-7), 0 when there is none. */
function validSequenceLength(bytes: Uint8Array, index: number): number {
  const b0 = bytes[index] ?? 0;
  const cont = (offset: number, low = 0x80, high = 0xbf): boolean => {
    const value = bytes[index + offset];
    return value !== undefined && value >= low && value <= high;
  };
  if (b0 < 0x80) return 1;
  if (b0 >= 0xc2 && b0 <= 0xdf) return cont(1) ? 2 : 0;
  if (b0 === 0xe0) return cont(1, 0xa0) && cont(2) ? 3 : 0;
  if ((b0 >= 0xe1 && b0 <= 0xec) || b0 === 0xee || b0 === 0xef) return cont(1) && cont(2) ? 3 : 0;
  if (b0 === 0xed) return cont(1, 0x80, 0x9f) && cont(2) ? 3 : 0;
  if (b0 === 0xf0) return cont(1, 0x90) && cont(2) && cont(3) ? 4 : 0;
  if (b0 >= 0xf1 && b0 <= 0xf3) return cont(1) && cont(2) && cont(3) ? 4 : 0;
  if (b0 === 0xf4) return cont(1, 0x80, 0x8f) && cont(2) && cont(3) ? 4 : 0;
  return 0;
}
