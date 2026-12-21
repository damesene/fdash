import { u16, u32, u64 } from "./bytes.ts";
import { ZipFormatError } from "./errors.ts";
import type { UnicodePath } from "./names.ts";

export const EXTRA_ZIP64 = 0x0001;
export const EXTRA_TIMESTAMP = 0x5455;
export const EXTRA_UNICODE_PATH = 0x7075;
export const MAX_U16 = 0xffff;
export const MAX_U32 = 0xffff_ffff;

/** The data of the first extra field with `id`; a truncated trailing field is ignored. */
export function findExtraField(extra: Uint8Array, id: number): Uint8Array | undefined {
  let offset = 0;
  while (offset + 4 <= extra.length) {
    const fieldId = u16(extra, offset);
    const size = u16(extra, offset + 2);
    const end = offset + 4 + size;
    if (end > extra.length) return undefined;
    if (fieldId === id) return extra.subarray(offset + 4, end);
    offset = end;
  }
  return undefined;
}

/** The 32-bit values of a central directory record that a ZIP64 extra field may replace. */
export interface Zip64Candidates {
  readonly uncompressedSize: number;
  readonly compressedSize: number;
  readonly localHeaderOffset: number;
}

/**
 * Applies the ZIP64 extended information extra field (APPNOTE 4.5.3): it holds 8-byte values only
 * for the fields whose 32-bit value is 0xFFFFFFFF, in the order uncompressed size, compressed size,
 * local header offset.
 */
export function applyZip64(extra: Uint8Array, values: Zip64Candidates): Zip64Candidates {
  const needs = [values.uncompressedSize, values.compressedSize, values.localHeaderOffset].map(
    (value) => value === MAX_U32,
  );
  if (!needs.includes(true)) return values;
  const field = findExtraField(extra, EXTRA_ZIP64);
  const resolved = [values.uncompressedSize, values.compressedSize, values.localHeaderOffset];
  let offset = 0;
  for (let i = 0; i < 3; i++) {
    if (!needs[i]) continue;
    if (field === undefined || offset + 8 > field.length)
      throw new ZipFormatError("The zip archive is corrupt: a ZIP64 extra field is missing");
    resolved[i] = u64(field, offset);
    offset += 8;
  }
  const [uncompressedSize = 0, compressedSize = 0, localHeaderOffset = 0] = resolved;
  return { uncompressedSize, compressedSize, localHeaderOffset };
}

/** The modification time of the extended timestamp extra field (0x5455), in milliseconds. */
export function timestampMtimeMs(extra: Uint8Array): number | undefined {
  const field = findExtraField(extra, EXTRA_TIMESTAMP);
  if (field === undefined || field.length < 5 || ((field[0] ?? 0) & 1) === 0) return undefined;
  const seconds = u32(field, 1) | 0;
  return seconds * 1000;
}

/** The Info-ZIP Unicode Path extra field (0x7075, version 1). */
export function unicodePath(extra: Uint8Array): UnicodePath | undefined {
  const field = findExtraField(extra, EXTRA_UNICODE_PATH);
  if (field === undefined || field.length < 5 || field[0] !== 1) return undefined;
  return { nameCrc32: u32(field, 1), name: field.slice(5) };
}
