import { ZipFormatError } from "./errors.ts";

/** Reads `length` bytes at `offset` of the archive. May return fewer bytes only at the end. */
export type ReadAt = (offset: number, length: number) => Promise<Uint8Array>;

const TWO_32 = 0x1_0000_0000;

export function view(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

export function u16(bytes: Uint8Array, offset: number): number {
  return view(bytes).getUint16(offset, true);
}

export function u32(bytes: Uint8Array, offset: number): number {
  return view(bytes).getUint32(offset, true);
}

/** An unsigned 64-bit little-endian value; above `Number.MAX_SAFE_INTEGER` the archive is corrupt. */
export function u64(bytes: Uint8Array, offset: number): number {
  const data = view(bytes);
  const low = data.getUint32(offset, true);
  const high = data.getUint32(offset + 4, true);
  if (high > 0x1f_ffff) throw new ZipFormatError("The zip archive is corrupt: a size or offset is too large");
  return high * TWO_32 + low;
}

/** Reads exactly `length` bytes or fails with "truncated". */
export async function readExact(read: ReadAt, offset: number, length: number): Promise<Uint8Array> {
  if (length === 0) return new Uint8Array(0);
  const bytes = await read(offset, length);
  if (bytes.length < length) throw new ZipFormatError("The zip archive is truncated");
  return bytes.length === length ? bytes : bytes.subarray(0, length);
}

export function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  let total = 0;
  for (const part of parts) total += part.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/** Builds a little-endian record of a known size. */
export class RecordBuilder {
  readonly bytes: Uint8Array;
  readonly #view: DataView;
  #offset = 0;

  constructor(size: number) {
    this.bytes = new Uint8Array(size);
    this.#view = view(this.bytes);
  }

  u16(value: number): this {
    this.#view.setUint16(this.#offset, value, true);
    this.#offset += 2;
    return this;
  }

  u32(value: number): this {
    this.#view.setUint32(this.#offset, value >>> 0, true);
    this.#offset += 4;
    return this;
  }

  u64(value: number): this {
    this.#view.setUint32(this.#offset, value % TWO_32, true);
    this.#view.setUint32(this.#offset + 4, Math.floor(value / TWO_32), true);
    this.#offset += 8;
    return this;
  }

  raw(bytes: Uint8Array): this {
    this.bytes.set(bytes, this.#offset);
    this.#offset += bytes.length;
    return this;
  }
}
