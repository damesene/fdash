import type { ReadAt } from "./bytes.ts";
import { u16, u32 } from "./bytes.ts";
import { ChunkedCursor } from "./chunked-cursor.ts";
import { dosToMs } from "./dos-time.ts";
import { CENTRAL_HEADER_SIZE, locateCentralDirectory } from "./end-records.ts";
import { ZipFormatError } from "./errors.ts";
import { applyZip64, timestampMtimeMs, unicodePath } from "./extra-fields.ts";
import { decodeEntryName } from "./names.ts";
import type { ZipEntry, ZipIndex } from "./zip-entry.ts";

const CENTRAL_SIGNATURE = 0x02014b50;
const DEFAULT_CHUNK = 1 << 20;
const HOST_UNIX = 3;
const HOST_DARWIN = 19;
const S_IFMT = 0o170000;
const S_IFLNK = 0o120000;
const S_IFDIR = 0o040000;

/**
 * Reads the central directory of a zip archive of `size` bytes through ranged reads: the tail of
 * the archive, the ZIP64 end records when present, then the central directory in chunks of
 * `chunkSize` bytes. Never reads entry data. Fails with `ZipFormatError`.
 */
export async function readZipIndex(read: ReadAt, size: number, chunkSize = DEFAULT_CHUNK): Promise<ZipIndex> {
  const location = await locateCentralDirectory(read, size);
  const cursor = new ChunkedCursor(read, location.offset, location.offset + location.size, chunkSize);
  const entries: ZipEntry[] = [];
  while (cursor.remaining >= 4) {
    const header = await cursor.take(Math.min(CENTRAL_HEADER_SIZE, cursor.remaining));
    if (header.length < CENTRAL_HEADER_SIZE || u32(header, 0) !== CENTRAL_SIGNATURE) {
      // Some writers leave padding after the records; accept it once the claimed count is reached.
      if (entries.length >= location.entryCount) break;
      throw new ZipFormatError("The zip archive is corrupt: bad central directory record");
    }
    entries.push(await readRecord(cursor, header.slice(), entries.length, size));
  }
  if (entries.length < location.entryCount)
    throw new ZipFormatError(
      "The zip archive is corrupt: the central directory has fewer entries than claimed",
    );
  return { entries, size };
}

async function readRecord(
  cursor: ChunkedCursor,
  header: Uint8Array,
  index: number,
  size: number,
): Promise<ZipEntry> {
  const madeBy = u16(header, 4);
  const flags = u16(header, 8);
  const method = u16(header, 10);
  const nameLength = u16(header, 28);
  const extraLength = u16(header, 30);
  const commentLength = u16(header, 32);
  const externalAttributes = u32(header, 38);
  const rawName = (await cursor.take(nameLength)).slice();
  const extra = (await cursor.take(extraLength)).slice();
  await cursor.take(commentLength);

  const values = applyZip64(extra, {
    uncompressedSize: u32(header, 24),
    compressedSize: u32(header, 20),
    localHeaderOffset: u32(header, 42),
  });
  if (values.localHeaderOffset + values.compressedSize > size)
    throw new ZipFormatError("The zip archive is truncated");
  const name = decodeEntryName(rawName, flags, unicodePath(extra));
  const host = madeBy >> 8;
  const mode = host === HOST_UNIX || host === HOST_DARWIN ? externalAttributes >>> 16 : 0;
  return {
    index,
    rawName,
    segments: name.segments,
    unsafe: name.unsafe,
    isDirectory: name.isDirectory || (mode & S_IFMT) === S_IFDIR,
    isSymlink: (mode & S_IFMT) === S_IFLNK,
    method,
    flags,
    encrypted: (flags & 1) !== 0,
    crc32: u32(header, 16),
    compressedSize: values.compressedSize,
    uncompressedSize: values.uncompressedSize,
    localHeaderOffset: values.localHeaderOffset,
    mtimeMs: timestampMtimeMs(extra) ?? dosToMs(u16(header, 12), u16(header, 14)),
  };
}
