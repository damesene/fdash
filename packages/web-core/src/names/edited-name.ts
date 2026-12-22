/**
 * Names the user types or edits (rename, new folder). A name that is valid UTF-8 is edited as it
 * is. A name that is not (possible on Linux) is edited in its canonical one-segment text form,
 * where every byte that is not text reads `%XX` and `%` itself reads `%25` (ADR-0004, G44): the
 * edited text is decoded back to bytes, so the parts the user did not touch keep their exact bytes
 * and the escaped display text (`\xFF`) never becomes a literal name.
 */
import { formatSegmentDisplay, formatSegmentText, type PathSegmentDto } from "@fdash-app/contracts";

export interface EditableName {
  /** What the name field starts with. */
  readonly text: string;
  /** Whether `%XX` in the field stands for a byte (the name is not valid UTF-8). */
  readonly escaped: boolean;
}

/** The text a name field starts with for an existing name. */
export function editableName(segment: PathSegmentDto): EditableName {
  return typeof segment === "string"
    ? { text: segment, escaped: false }
    : { text: formatSegmentText(segment), escaped: true };
}

/**
 * The name a field holds, as a path segment; `null` when it cannot be a name (empty, `.`, `..`, a
 * `/` or NUL, or in escaped mode a `%` not followed by two hex digits).
 */
export function parseEditedName(text: string, escaped: boolean): PathSegmentDto | null {
  if (!escaped) return usableText(text) ? text : null;
  const bytes = decodePercent(text);
  if (bytes === null || bytes.length === 0 || bytes.includes(0x2f) || bytes.includes(0)) return null;
  const segment = { bytes: base64(bytes) };
  // Valid UTF-8 escapes no byte at or above 0x80; then the name travels as a plain string.
  if (/%[89A-F][0-9A-F]/.test(formatSegmentText(segment))) return segment;
  const plain = formatSegmentDisplay(segment);
  return usableText(plain) ? plain : null;
}

/** Whether two segments name the same bytes (a string and its UTF-8 `{ bytes }` are equal). */
export function sameSegment(a: PathSegmentDto, b: PathSegmentDto): boolean {
  return formatSegmentText(a) === formatSegmentText(b);
}

function usableText(text: string): boolean {
  return text.trim() !== "" && text !== "." && text !== ".." && !text.includes("/") && !text.includes("\0");
}

/** `%XX` to its byte, every other character to its UTF-8 bytes; `null` on a broken escape. */
function decodePercent(text: string): number[] | null {
  const bytes: number[] = [];
  let index = 0;
  while (index < text.length) {
    const char = text[index] ?? "";
    if (char === "%") {
      const hex = text.slice(index + 1, index + 3);
      if (!/^[0-9A-Fa-f]{2}$/.test(hex)) return null;
      bytes.push(Number.parseInt(hex, 16));
      index += 3;
      continue;
    }
    const codePoint = text.codePointAt(index) ?? 0;
    bytes.push(...utf8(codePoint));
    index += codePoint > 0xffff ? 2 : 1;
  }
  return bytes;
}

function utf8(codePoint: number): number[] {
  if (codePoint < 0x80) return [codePoint];
  if (codePoint < 0x800) return [0xc0 | (codePoint >> 6), 0x80 | (codePoint & 0x3f)];
  if (codePoint < 0x10000)
    return [0xe0 | (codePoint >> 12), 0x80 | ((codePoint >> 6) & 0x3f), 0x80 | (codePoint & 0x3f)];
  return [
    0xf0 | (codePoint >> 18),
    0x80 | ((codePoint >> 12) & 0x3f),
    0x80 | ((codePoint >> 6) & 0x3f),
    0x80 | (codePoint & 0x3f),
  ];
}

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function base64(bytes: readonly number[]): string {
  let text = "";
  for (let index = 0; index < bytes.length; index += 3) {
    const [a = 0, b = 0, c = 0] = bytes.slice(index, index + 3);
    const chunk = (a << 16) | (b << 8) | c;
    const left = bytes.length - index;
    text += ALPHABET[(chunk >> 18) & 63] ?? "";
    text += ALPHABET[(chunk >> 12) & 63] ?? "";
    text += left > 1 ? (ALPHABET[(chunk >> 6) & 63] ?? "") : "=";
    text += left > 2 ? (ALPHABET[chunk & 63] ?? "") : "=";
  }
  return text;
}
