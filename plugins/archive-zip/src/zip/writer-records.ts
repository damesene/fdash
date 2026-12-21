import { RecordBuilder } from "./bytes.ts";
import type { DosDateTime } from "./dos-time.ts";
import { EXTRA_TIMESTAMP, EXTRA_ZIP64, MAX_U16, MAX_U32 } from "./extra-fields.ts";

const VERSION = 20;
const VERSION_ZIP64 = 45;
const MADE_BY_UNIX = 3 << 8;
const MODE_FILE = 0o100644;
const MODE_DIRECTORY = 0o040755;
const DOS_DIRECTORY = 0x10;

/** What the central directory needs to know about a written entry. */
export interface WrittenEntry {
  readonly name: Uint8Array;
  readonly isDirectory: boolean;
  readonly flags: number;
  readonly method: number;
  readonly dos: DosDateTime;
  readonly mtimeMs: number;
  readonly crc32: number;
  readonly compressedSize: number;
  readonly uncompressedSize: number;
  readonly offset: number;
  /** The local header carries a ZIP64 extra field. */
  readonly zip64: boolean;
}

export type LocalHeaderFields = Pick<WrittenEntry, "name" | "flags" | "method" | "dos" | "mtimeMs" | "zip64">;

function timestampExtra(mtimeMs: number): Uint8Array {
  const seconds = Math.min(Math.max(Math.floor(mtimeMs / 1000), -0x8000_0000), 0x7fff_ffff);
  return new RecordBuilder(9).u16(EXTRA_TIMESTAMP).u16(5).raw(Uint8Array.of(1)).u32(seconds).bytes;
}

/** A local file header whose CRC and sizes follow in a data descriptor (or are zero). */
export function localHeader(fields: LocalHeaderFields): Uint8Array {
  const zip64Extra = fields.zip64
    ? new RecordBuilder(20).u16(EXTRA_ZIP64).u16(16).u64(0).u64(0).bytes
    : new Uint8Array(0);
  const timestamp = timestampExtra(fields.mtimeMs);
  const sizes = fields.zip64 ? MAX_U32 : 0;
  return new RecordBuilder(30 + fields.name.length + zip64Extra.length + timestamp.length)
    .u32(0x04034b50)
    .u16(fields.zip64 ? VERSION_ZIP64 : VERSION)
    .u16(fields.flags)
    .u16(fields.method)
    .u16(fields.dos.time)
    .u16(fields.dos.date)
    .u32(0)
    .u32(sizes)
    .u32(sizes)
    .u16(fields.name.length)
    .u16(zip64Extra.length + timestamp.length)
    .raw(fields.name)
    .raw(zip64Extra)
    .raw(timestamp).bytes;
}

/** The data descriptor after an entry's data; 8-byte sizes for ZIP64 entries. */
export function dataDescriptor(
  crc32: number,
  compressedSize: number,
  uncompressedSize: number,
  zip64: boolean,
): Uint8Array {
  const record = new RecordBuilder(zip64 ? 24 : 16).u32(0x08074b50).u32(crc32);
  return (
    zip64
      ? record.u64(compressedSize).u64(uncompressedSize)
      : record.u32(compressedSize).u32(uncompressedSize)
  ).bytes;
}

/** A central directory record; `forceZip64` writes the ZIP64 extra field for every value. */
export function centralRecord(entry: WrittenEntry, forceZip64: boolean): Uint8Array {
  const overflow = (value: number) => forceZip64 || value >= MAX_U32;
  const wide = [entry.uncompressedSize, entry.compressedSize, entry.offset].filter(overflow);
  const zip64Extra = new RecordBuilder(wide.length === 0 ? 0 : 4 + 8 * wide.length);
  if (wide.length > 0) zip64Extra.u16(EXTRA_ZIP64).u16(8 * wide.length);
  for (const value of wide) zip64Extra.u64(value);
  const timestamp = timestampExtra(entry.mtimeMs);
  const version = wide.length > 0 || entry.zip64 ? VERSION_ZIP64 : VERSION;
  const attributes = entry.isDirectory
    ? ((MODE_DIRECTORY << 16) | DOS_DIRECTORY) >>> 0
    : (MODE_FILE << 16) >>> 0;
  const narrow = (value: number) => (overflow(value) ? MAX_U32 : value);
  return new RecordBuilder(46 + entry.name.length + zip64Extra.bytes.length + timestamp.length)
    .u32(0x02014b50)
    .u16(MADE_BY_UNIX | version)
    .u16(version)
    .u16(entry.flags)
    .u16(entry.method)
    .u16(entry.dos.time)
    .u16(entry.dos.date)
    .u32(entry.crc32)
    .u32(narrow(entry.compressedSize))
    .u32(narrow(entry.uncompressedSize))
    .u16(entry.name.length)
    .u16(zip64Extra.bytes.length + timestamp.length)
    .u16(0)
    .u16(0)
    .u16(0)
    .u32(attributes)
    .u32(narrow(entry.offset))
    .raw(entry.name)
    .raw(zip64Extra.bytes)
    .raw(timestamp).bytes;
}

/** The central directory's placement, for the end records. */
export interface CentralDirectorySummary {
  readonly entryCount: number;
  readonly offset: number;
  readonly size: number;
}

/** The ZIP64 end of central directory record and locator (written at `recordOffset`). */
export function zip64EndRecords(summary: CentralDirectorySummary, recordOffset: number): Uint8Array {
  return new RecordBuilder(56 + 20)
    .u32(0x06064b50)
    .u64(44)
    .u16(MADE_BY_UNIX | VERSION_ZIP64)
    .u16(VERSION_ZIP64)
    .u32(0)
    .u32(0)
    .u64(summary.entryCount)
    .u64(summary.entryCount)
    .u64(summary.size)
    .u64(summary.offset)
    .u32(0x07064b50)
    .u32(0)
    .u64(recordOffset)
    .u32(1).bytes;
}

/** The end of central directory record; overflowing (or, when forced, all) values hold ZIP64 sentinels. */
export function endRecord(summary: CentralDirectorySummary, forceSentinels: boolean): Uint8Array {
  const fit = (value: number, max: number) => (forceSentinels || value >= max ? max : value);
  const count = fit(summary.entryCount, MAX_U16);
  return new RecordBuilder(22)
    .u32(0x06054b50)
    .u16(0)
    .u16(0)
    .u16(count)
    .u16(count)
    .u32(fit(summary.size, MAX_U32))
    .u32(fit(summary.offset, MAX_U32))
    .u16(0).bytes;
}
