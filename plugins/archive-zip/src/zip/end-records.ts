import { type ReadAt, readExact, u16, u32, u64 } from "./bytes.ts";
import { ZipFormatError } from "./errors.ts";
import { MAX_U16, MAX_U32 } from "./extra-fields.ts";

const EOCD_SIGNATURE = 0x06054b50;
const ZIP64_LOCATOR_SIGNATURE = 0x07064b50;
const ZIP64_EOCD_SIGNATURE = 0x06064b50;
const EOCD_SIZE = 22;
const ZIP64_LOCATOR_SIZE = 20;
const ZIP64_EOCD_SIZE = 56;
/** The end of central directory record plus the longest possible comment. */
const MAX_TAIL = EOCD_SIZE + MAX_U16;
/** The smallest central directory record. */
export const CENTRAL_HEADER_SIZE = 46;

/** Where the central directory is and how many records it claims. */
export interface CentralDirectoryLocation {
  readonly offset: number;
  readonly size: number;
  readonly entryCount: number;
}

const MULTI_DISK = "Multi-disk zip archives are not supported";

/**
 * Finds the end of central directory record (one ranged read of the last 65,557 bytes at most),
 * follows the ZIP64 locator when present and checks that the central directory fits the archive.
 */
export async function locateCentralDirectory(read: ReadAt, size: number): Promise<CentralDirectoryLocation> {
  if (size < EOCD_SIZE) throw new ZipFormatError("Not a zip archive: no end of central directory record");
  const tailLength = Math.min(size, MAX_TAIL);
  const tailStart = size - tailLength;
  const tail = await readExact(read, tailStart, tailLength);
  const at = findEocd(tail);
  if (at < 0) throw new ZipFormatError("Not a zip archive: no end of central directory record");
  const eocdOffset = tailStart + at;
  const disk = u16(tail, at + 4);
  const cdDisk = u16(tail, at + 6);
  let entriesOnDisk = u16(tail, at + 8);
  let entryCount = u16(tail, at + 10);
  let cdSize = u32(tail, at + 12);
  let cdOffset = u32(tail, at + 16);
  let cdEnd = eocdOffset;

  const locator = await readLocator(read, tail, at, eocdOffset);
  if (locator !== undefined) {
    if (u32(locator, 4) !== 0 || u32(locator, 16) > 1) throw new ZipFormatError(MULTI_DISK);
    const recordOffset = u64(locator, 8);
    if (recordOffset + ZIP64_EOCD_SIZE > eocdOffset - ZIP64_LOCATOR_SIZE)
      throw new ZipFormatError("The zip archive is corrupt: bad ZIP64 end of central directory locator");
    const record = await readExact(read, recordOffset, ZIP64_EOCD_SIZE);
    if (u32(record, 0) !== ZIP64_EOCD_SIGNATURE)
      throw new ZipFormatError("The zip archive is corrupt: no ZIP64 end of central directory record");
    if (u32(record, 16) !== 0 || u32(record, 20) !== 0) throw new ZipFormatError(MULTI_DISK);
    entriesOnDisk = u64(record, 24);
    entryCount = u64(record, 32);
    cdSize = u64(record, 40);
    cdOffset = u64(record, 48);
    cdEnd = recordOffset;
  } else if (disk !== 0 || cdDisk !== 0) throw new ZipFormatError(MULTI_DISK);
  if (entriesOnDisk !== entryCount) throw new ZipFormatError(MULTI_DISK);
  if (cdOffset + cdSize > cdEnd) {
    const sentinel = cdOffset === MAX_U32 || cdSize === MAX_U32 || entryCount === MAX_U16;
    throw new ZipFormatError(
      sentinel
        ? "The zip archive is corrupt: ZIP64 values without a ZIP64 end of central directory record"
        : "The zip archive is truncated",
    );
  }
  if (entryCount * CENTRAL_HEADER_SIZE > cdSize)
    throw new ZipFormatError(
      `The zip archive is corrupt: the central directory cannot hold ${entryCount} entries`,
    );
  return { offset: cdOffset, size: cdSize, entryCount };
}

/** The ZIP64 end of central directory locator just before the end record, if there is one. */
async function readLocator(
  read: ReadAt,
  tail: Uint8Array,
  at: number,
  eocdOffset: number,
): Promise<Uint8Array | undefined> {
  let locator: Uint8Array | undefined;
  if (at >= ZIP64_LOCATOR_SIZE) locator = tail.subarray(at - ZIP64_LOCATOR_SIZE, at);
  else if (eocdOffset >= ZIP64_LOCATOR_SIZE)
    locator = await readExact(read, eocdOffset - ZIP64_LOCATOR_SIZE, ZIP64_LOCATOR_SIZE);
  return locator !== undefined && u32(locator, 0) === ZIP64_LOCATOR_SIGNATURE ? locator : undefined;
}

/**
 * The position of the end of central directory record: the last one whose comment ends exactly at
 * the end of the archive (so a record-like sequence inside the comment is not taken for it), else
 * the last one whose comment fits (some writers leave bytes after the record).
 */
function findEocd(tail: Uint8Array): number {
  let fitting = -1;
  for (let i = tail.length - EOCD_SIZE; i >= 0; i--) {
    if (tail[i] !== 0x50 || tail[i + 1] !== 0x4b || u32(tail, i) !== EOCD_SIGNATURE) continue;
    const end = i + EOCD_SIZE + u16(tail, i + 20);
    if (end === tail.length) return i;
    if (end < tail.length && fitting < 0) fitting = i;
  }
  return fitting;
}
