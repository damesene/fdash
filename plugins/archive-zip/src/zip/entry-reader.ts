import { type ReadAt, readExact, u16, u32 } from "./bytes.ts";
import { inflateRaw } from "./compression.ts";
import { Crc32 } from "./crc32.ts";
import { ZipFormatError } from "./errors.ts";
import type { ZipEntry } from "./zip-entry.ts";

const LOCAL_SIGNATURE = 0x04034b50;
const LOCAL_HEADER_SIZE = 30;
export const METHOD_STORED = 0;
export const METHOD_DEFLATE = 8;

/** A part of an entry's uncompressed data: `length` bytes from `offset` (both default to all). */
export interface EntryRange {
  readonly offset?: number;
  readonly length?: number;
}

/**
 * Streams the uncompressed data of `entry` through ranged reads of `chunkSize` bytes. A full read
 * verifies the CRC-32 and the size at the end; a ranged read skips and limits the output without
 * that check (stored entries read only the requested bytes). Fails with `ZipFormatError` for
 * encrypted entries, unsupported methods and corrupt data. Stopping early cancels cleanly.
 */
export async function* readEntry(
  read: ReadAt,
  entry: ZipEntry,
  range?: EntryRange,
  chunkSize = 1 << 20,
): AsyncGenerator<Uint8Array, void, undefined> {
  if (entry.encrypted) throw new ZipFormatError("Encrypted entries are not supported");
  if (entry.method !== METHOD_STORED && entry.method !== METHOD_DEFLATE)
    throw new ZipFormatError(`Compression method ${entry.method} is not supported`);
  const start = Math.max(0, range?.offset ?? 0);
  const length = Math.max(
    0,
    Math.min(range?.length ?? Number.POSITIVE_INFINITY, entry.uncompressedSize - start),
  );
  const partial = start > 0 || length < entry.uncompressedSize;
  if (partial && length === 0) return;
  const dataStart = await locateData(read, entry);

  if (entry.method === METHOD_STORED) {
    if (entry.compressedSize !== entry.uncompressedSize)
      throw new ZipFormatError("The entry is corrupt (stored sizes differ)");
    const chunks = readRange(read, dataStart + start, partial ? length : entry.compressedSize, chunkSize);
    yield* partial ? chunks : verified(chunks, entry);
    return;
  }
  const inflated = inflateRaw(readRange(read, dataStart, entry.compressedSize, chunkSize));
  yield* partial ? slice(inflated, start, length) : verified(inflated, entry);
}

/** The archive offset of the entry's data, after its local header. */
async function locateData(read: ReadAt, entry: ZipEntry): Promise<number> {
  const header = await readExact(read, entry.localHeaderOffset, LOCAL_HEADER_SIZE);
  if (u32(header, 0) !== LOCAL_SIGNATURE)
    throw new ZipFormatError("The zip archive is corrupt: an entry's local header is missing");
  return entry.localHeaderOffset + LOCAL_HEADER_SIZE + u16(header, 26) + u16(header, 28);
}

async function* readRange(
  read: ReadAt,
  offset: number,
  length: number,
  chunkSize: number,
): AsyncGenerator<Uint8Array> {
  const end = offset + length;
  for (let at = offset; at < end; at += chunkSize)
    yield await readExact(read, at, Math.min(chunkSize, end - at));
}

async function* verified(chunks: AsyncIterable<Uint8Array>, entry: ZipEntry): AsyncGenerator<Uint8Array> {
  const crc = new Crc32();
  let size = 0;
  for await (const chunk of chunks) {
    size += chunk.length;
    if (size > entry.uncompressedSize) throw new ZipFormatError("The entry is corrupt (size mismatch)");
    crc.update(chunk);
    yield chunk;
  }
  if (size !== entry.uncompressedSize) throw new ZipFormatError("The entry is corrupt (size mismatch)");
  if (crc.digest() !== entry.crc32) throw new ZipFormatError("The entry is corrupt (CRC mismatch)");
}

async function* slice(
  chunks: AsyncIterable<Uint8Array>,
  start: number,
  length: number,
): AsyncGenerator<Uint8Array> {
  let position = 0;
  let left = length;
  for await (const chunk of chunks) {
    const from = Math.max(0, start - position);
    position += chunk.length;
    if (from >= chunk.length) continue;
    const part = chunk.subarray(from, from + Math.min(left, chunk.length - from));
    left -= part.length;
    yield part;
    if (left === 0) return;
  }
}
