import { utf8, zlib } from "./node-apis.ts";

/** One entry of a hand-built archive. Every field has a plain default. */
export interface FixtureEntry {
  readonly name: string | Uint8Array;
  readonly data?: Uint8Array;
  /** 0 stored (default), 8 deflate, anything else is written stored but labelled so. */
  readonly method?: number;
  readonly flags?: number;
  /** Overrides the computed CRC-32 (to build a corrupt entry). */
  readonly crc32?: number;
  /** Extra fields for the central record (and the local header). */
  readonly extra?: Uint8Array;
  readonly madeBy?: number;
  readonly externalAttributes?: number;
  readonly dosTime?: number;
  readonly dosDate?: number;
  /** Write sizes and the local header offset as 0xFFFFFFFF with a ZIP64 extra field. */
  readonly zip64?: boolean;
}

export interface FixtureOptions {
  readonly comment?: Uint8Array;
  /** Write ZIP64 end records and sentinel values in the end record. */
  readonly zip64End?: boolean;
}

/** An extra field: id, size and data. */
export function extraField(id: number, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(4 + data.length);
  const view = new DataView(out.buffer);
  view.setUint16(0, id, true);
  view.setUint16(2, data.length, true);
  out.set(data, 4);
  return out;
}

class Writer {
  readonly parts: Uint8Array[] = [];
  length = 0;

  bytes(data: Uint8Array): this {
    this.parts.push(data);
    this.length += data.length;
    return this;
  }

  u16(value: number): this {
    const out = new Uint8Array(2);
    new DataView(out.buffer).setUint16(0, value, true);
    return this.bytes(out);
  }

  u32(value: number): this {
    const out = new Uint8Array(4);
    new DataView(out.buffer).setUint32(0, value >>> 0, true);
    return this.bytes(out);
  }

  u64(value: number): this {
    const out = new Uint8Array(8);
    new DataView(out.buffer).setBigUint64(0, BigInt(value), true);
    return this.bytes(out);
  }

  result(): Uint8Array {
    const out = new Uint8Array(this.length);
    let offset = 0;
    for (const part of this.parts) {
      out.set(part, offset);
      offset += part.length;
    }
    return out;
  }
}

function u64Bytes(...values: number[]): Uint8Array {
  const w = new Writer();
  for (const value of values) w.u64(value);
  return w.result();
}

/** Assembles a zip archive by hand: local headers and data, central directory, end records. */
export function buildZip(entries: readonly FixtureEntry[], options: FixtureOptions = {}): Uint8Array {
  const out = new Writer();
  const central = new Writer();
  for (const entry of entries) {
    const name = typeof entry.name === "string" ? utf8(entry.name) : entry.name;
    const data = entry.data ?? new Uint8Array(0);
    const method = entry.method ?? 0;
    const stored = method === 8 ? zlib.deflateRawSync(data) : data;
    const crc = entry.crc32 ?? zlib.crc32(data) >>> 0;
    const offset = out.length;
    const zip64 = entry.zip64 === true;
    const extra = entry.extra ?? new Uint8Array(0);
    const centralExtra = zip64
      ? concat(extraField(0x0001, u64Bytes(data.length, stored.length, offset)), extra)
      : extra;
    const flags = entry.flags ?? 0;
    const time = entry.dosTime ?? 0;
    const date = entry.dosDate ?? 0x21;
    out
      .u32(0x04034b50)
      .u16(zip64 ? 45 : 20)
      .u16(flags)
      .u16(method)
      .u16(time)
      .u16(date)
      .u32(crc)
      .u32(zip64 ? 0xffffffff : stored.length)
      .u32(zip64 ? 0xffffffff : data.length)
      .u16(name.length)
      .u16(extra.length)
      .bytes(name)
      .bytes(extra)
      .bytes(stored);
    central
      .u32(0x02014b50)
      .u16(entry.madeBy ?? 20)
      .u16(zip64 ? 45 : 20)
      .u16(flags)
      .u16(method)
      .u16(time)
      .u16(date)
      .u32(crc)
      .u32(zip64 ? 0xffffffff : stored.length)
      .u32(zip64 ? 0xffffffff : data.length)
      .u16(name.length)
      .u16(centralExtra.length)
      .u16(0)
      .u16(0)
      .u16(0)
      .u32(entry.externalAttributes ?? 0)
      .u32(zip64 ? 0xffffffff : offset)
      .bytes(name)
      .bytes(centralExtra);
  }
  const cdOffset = out.length;
  const cd = central.result();
  out.bytes(cd);
  const count = entries.length;
  if (options.zip64End === true) {
    const recordOffset = out.length;
    out
      .u32(0x06064b50)
      .u64(44)
      .u16(45)
      .u16(45)
      .u32(0)
      .u32(0)
      .u64(count)
      .u64(count)
      .u64(cd.length)
      .u64(cdOffset);
    out.u32(0x07064b50).u32(0).u64(recordOffset).u32(1);
  }
  const sentinel = options.zip64End === true;
  const comment = options.comment ?? new Uint8Array(0);
  out
    .u32(0x06054b50)
    .u16(0)
    .u16(0)
    .u16(sentinel ? 0xffff : count)
    .u16(sentinel ? 0xffff : count)
    .u32(sentinel ? 0xffffffff : cd.length)
    .u32(sentinel ? 0xffffffff : cdOffset)
    .u16(comment.length)
    .bytes(comment);
  return out.result();
}

export function concat(...parts: Uint8Array[]): Uint8Array {
  const w = new Writer();
  for (const part of parts) w.bytes(part);
  return w.result();
}

/** A ranged reader over bytes in memory that records every read. */
export interface MemoryReader {
  readonly read: (offset: number, length: number) => Promise<Uint8Array>;
  readonly reads: { offset: number; length: number }[];
  readonly bytesRead: () => number;
  /** Reads started and not yet finished. */
  readonly pending: () => number;
}

export function memoryReader(bytes: Uint8Array): MemoryReader {
  const reads: { offset: number; length: number }[] = [];
  let pending = 0;
  return {
    reads,
    bytesRead: () => reads.reduce((sum, read) => sum + read.length, 0),
    pending: () => pending,
    read: async (offset, length) => {
      reads.push({ offset, length });
      pending++;
      await Promise.resolve();
      pending--;
      return bytes.slice(offset, offset + length);
    },
  };
}

/** Every chunk of `chunks`, joined. */
export async function collect(chunks: AsyncIterable<Uint8Array>): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  for await (const chunk of chunks) parts.push(chunk);
  return concat(...parts);
}

/** Deterministic pseudo-random bytes (compress poorly). */
export function noise(length: number, seed = 1): Uint8Array {
  const out = new Uint8Array(length);
  let state = seed >>> 0 || 1;
  for (let i = 0; i < length; i++) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    out[i] = state & 0xff;
  }
  return out;
}

/** The names (a folder ends with `/`) and methods in the central directory, read without the code under test. */
export function listed(zip: Uint8Array): { name: string; method: number }[] {
  const bytes = Buffer.from(zip.buffer, zip.byteOffset, zip.byteLength);
  const end = bytes.lastIndexOf("PK\u0005\u0006");
  let at = bytes.readUInt32LE(end + 16);
  return Array.from({ length: bytes.readUInt16LE(end + 10) }, () => {
    const nameEnd = at + 46 + bytes.readUInt16LE(at + 28);
    const entry = { name: bytes.toString("utf8", at + 46, nameEnd), method: bytes.readUInt16LE(at + 10) };
    at = nameEnd + bytes.readUInt16LE(at + 30) + bytes.readUInt16LE(at + 32);
    return entry;
  });
}
