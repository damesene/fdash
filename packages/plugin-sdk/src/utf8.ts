/**
 * UTF-8 without `TextEncoder`: the SDK compiles against plain ES2024, which has neither a DOM nor
 * Node, so it converts text itself (HTTP bodies, the test harness). Invalid input decodes to U+FFFD.
 */

/** How many bytes a text has, without making them. */
export function utf8Length(text: string): number {
  let bytes = 0;
  for (let at = 0; at < text.length; at += 1) {
    const unit = text.charCodeAt(at);
    // Two units of a pair are four bytes together.
    if (unit < 0x80) bytes += 1;
    else bytes += unit < 0x800 || (unit >= 0xd800 && unit <= 0xdfff) ? 2 : 3;
  }
  return bytes;
}

export function utf8Bytes(text: string): Uint8Array {
  const bytes: number[] = [];
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0xfffd;
    if (code < 0x80) bytes.push(code);
    else if (code < 0x800) bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    else if (code < 0x10000)
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    else
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
  }
  return Uint8Array.from(bytes);
}

const SEQUENCE: readonly [number, number, number][] = [
  // [lead byte mask, lead byte value, continuation bytes]
  [0x80, 0x00, 0],
  [0xe0, 0xc0, 1],
  [0xf0, 0xe0, 2],
  [0xf8, 0xf0, 3],
];
const MIN_CODE = [0, 0x80, 0x800, 0x10000];

export function utf8Text(bytes: Uint8Array): string {
  let text = "";
  let index = 0;
  while (index < bytes.length) {
    const lead = bytes[index] ?? 0;
    const form = SEQUENCE.find(([mask, value]) => (lead & mask) === value);
    const extra = form?.[2] ?? -1;
    let code = extra < 0 ? -1 : lead & (0x7f >> extra);
    for (let next = 1; next <= extra && code >= 0; next += 1) {
      const byte = bytes[index + next];
      code = byte !== undefined && (byte & 0xc0) === 0x80 ? (code << 6) | (byte & 0x3f) : -1;
    }
    const valid = code >= (MIN_CODE[extra] ?? 0) && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff);
    text += valid ? String.fromCodePoint(code) : "\ufffd";
    index += valid ? extra + 1 : 1;
  }
  return text;
}

export function concatBytes(chunks: readonly Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}
