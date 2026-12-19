/** UTF-8 helpers for the test fakes; the pure layers have no `TextEncoder`/`TextDecoder` types. */

export function encodeUtf8(text: string): Uint8Array {
  const bytes: number[] = [];
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if (code < 0x80) {
      bytes.push(code);
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code < 0x10000) {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    } else {
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    }
  }
  return Uint8Array.from(bytes);
}

/** Decodes well-formed UTF-8 (as produced by {@link encodeUtf8}). */
export function decodeUtf8(bytes: Uint8Array): string {
  let text = "";
  let index = 0;
  const at = (offset: number): number => (bytes[index + offset] ?? 0) & 0x3f;
  while (index < bytes.length) {
    const first = bytes[index] ?? 0;
    if (first < 0x80) {
      text += String.fromCodePoint(first);
      index += 1;
    } else if (first < 0xe0) {
      text += String.fromCodePoint(((first & 0x1f) << 6) | at(1));
      index += 2;
    } else if (first < 0xf0) {
      text += String.fromCodePoint(((first & 0x0f) << 12) | (at(1) << 6) | at(2));
      index += 3;
    } else {
      text += String.fromCodePoint(((first & 0x07) << 18) | (at(1) << 12) | (at(2) << 6) | at(3));
      index += 4;
    }
  }
  return text;
}
