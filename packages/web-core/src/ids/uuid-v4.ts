/** How many random bytes a version 4 UUID is made of. */
export const UUID_V4_BYTES = 16;

/**
 * Formats 16 random bytes as a version 4 UUID (RFC 9562 section 5.4): sets the version nibble to 4
 * and the variant bits to `10`, then writes the lower-case `8-4-4-4-12` form. The bytes come from
 * the environment (the web app's `randomUuid` in `infrastructure/`), so this stays pure.
 * Passing other than 16 bytes is a bug and throws.
 */
export function formatUuidV4(bytes: Uint8Array): string {
  if (bytes.length !== UUID_V4_BYTES)
    throw new RangeError(`A UUID needs ${UUID_V4_BYTES} bytes, got ${bytes.length}`);
  let hex = "";
  for (let index = 0; index < UUID_V4_BYTES; index++) {
    let byte = bytes[index] ?? 0;
    if (index === 6) byte = (byte & 0x0f) | 0x40;
    if (index === 8) byte = (byte & 0x3f) | 0x80;
    hex += byte.toString(16).padStart(2, "0");
  }
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Whether `text` is a version 4 UUID in its canonical lower-case form. */
export function isUuidV4(text: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(text);
}
