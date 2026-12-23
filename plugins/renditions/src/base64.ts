const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** Standard base64 with padding (no `btoa` or `Buffer` in plugin code's types). */
export function base64(bytes: Uint8Array): string {
  let text = "";
  for (let at = 0; at < bytes.length; at += 3) {
    const a = bytes[at] ?? 0;
    const b = bytes[at + 1];
    const c = bytes[at + 2];
    const bits = (a << 16) | ((b ?? 0) << 8) | (c ?? 0);
    text += ALPHABET[(bits >> 18) & 63];
    text += ALPHABET[(bits >> 12) & 63];
    text += b === undefined ? "=" : ALPHABET[(bits >> 6) & 63];
    text += c === undefined ? "=" : ALPHABET[bits & 63];
  }
  return text;
}
