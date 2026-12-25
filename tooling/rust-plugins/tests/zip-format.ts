import type { PathSegment } from "@fdash-app/plugin-sdk/server";
import type { ReadAt } from "../../../plugins/archive-zip/src/zip/bytes.ts";
import type { EntryRange } from "../../../plugins/archive-zip/src/zip/entry-reader.ts";
import type { Zip64Candidates } from "../../../plugins/archive-zip/src/zip/extra-fields.ts";
import type { DecodedName, UnicodePath } from "../../../plugins/archive-zip/src/zip/names.ts";
import type { AddFileOptions, ZipWriterOptions } from "../../../plugins/archive-zip/src/zip/writer.ts";
import type { ZipEntry, ZipIndex } from "../../../plugins/archive-zip/src/zip/zip-entry.ts";
import { type Data, type Node, type Path, readerOf, sync, waiting, zip } from "./zip-component.ts";

/**
 * The zip format in Rust (`plugins/archive-zip/format`) behind the names of the JavaScript modules in
 * `plugins/archive-zip/src/zip`, so that their tests run against it as they are.
 */

const big = (value: number | undefined) => (value === undefined ? undefined : BigInt(value));

function toData(entry: ZipEntry): Data {
  return {
    method: entry.method,
    encrypted: entry.encrypted,
    crc32: entry.crc32,
    compressedSize: BigInt(entry.compressedSize),
    uncompressedSize: BigInt(entry.uncompressedSize),
    localHeaderOffset: BigInt(entry.localHeaderOffset),
  };
}

export const centralDirectory = {
  async readZipIndex(read: ReadAt, size: number, chunkSize?: number): Promise<ZipIndex> {
    const reader = readerOf(read);
    const records = await waiting(reader, () => zip.readIndex(reader, BigInt(size), big(chunkSize)));
    const entries = records.map(
      ({ data, mtimeMs, isUnsafe, ...record }, index): ZipEntry => ({
        index,
        ...record,
        unsafe: isUnsafe,
        method: data.method,
        encrypted: data.encrypted,
        crc32: data.crc32,
        compressedSize: Number(data.compressedSize),
        uncompressedSize: Number(data.uncompressedSize),
        localHeaderOffset: Number(data.localHeaderOffset),
        mtimeMs: Number(mtimeMs),
      }),
    );
    return { entries, size };
  },
};

export const entryReader = {
  METHOD_STORED: 0,
  METHOD_DEFLATE: 8,
  async *readEntry(read: ReadAt, entry: ZipEntry, range: EntryRange = {}, chunkSize?: number) {
    const reader = readerOf(read);
    const { offset, length } = range;
    const open = zip.openEntry(reader, toData(entry), big(offset), big(length), big(chunkSize));
    for (;;) {
      const piece = await waiting(reader, () => zip.next(open));
      if (piece === undefined) return;
      yield piece;
    }
  },
};

export const compression = {
  async *inflateRaw(input: AsyncIterable<Uint8Array>) {
    const inflate = zip.inflateNew();
    for await (const data of input) {
      zip.inflatePut(inflate, data);
      for (let out = step(inflate); out !== undefined; out = step(inflate)) yield out;
    }
    sync(() => zip.inflateEnd(inflate));
  },
  async *deflateRaw(input: AsyncIterable<Uint8Array>) {
    const deflate = zip.deflateNew();
    for await (const data of input) yield zip.deflatePush(deflate, data);
    yield zip.deflateEnd(deflate);
  },
};

const step = (inflate: number) => sync(() => zip.inflateStep(inflate));

export const crc32 = {
  Crc32: class {
    readonly #crc = zip.crc32New();
    update(bytes: Uint8Array): void {
      zip.crc32Update(this.#crc, bytes);
    }
    digest(): number {
      return zip.crc32Digest(this.#crc);
    }
  },
};

export const cp437 = { decodeCp437: (bytes: Uint8Array) => zip.decodeCp437(bytes) };

export const utf8 = {
  decodeUtf8(bytes: Uint8Array): string | undefined {
    const name = zip.toSegment(bytes);
    return name.tag === "text" ? name.val : undefined;
  },
  encodeUtf8: (val: string) => zip.fromSegment({ tag: "text", val }),
};

export const base64 = {
  /** Only names that are not text are written as base64: 0xFF makes any bytes one, in a group of its own. */
  encodeBase64(bytes: Uint8Array): string {
    const name = zip.toSegment(Uint8Array.of(0xff, 0xff, 0xff, ...bytes));
    return name.val.slice(4);
  },
  decodeBase64: (val: string) => zip.fromSegment({ tag: "bytes", val }),
};

export const names = {
  FLAG_UTF8: 0x0800,
  decodeEntryName(raw: Uint8Array, flags: number, unicodePath?: UnicodePath): DecodedName {
    const { segments, isDirectory, isUnsafe } = zip.decodeEntryName(
      raw,
      flags,
      // The test makes a wrong CRC with `^`, which JavaScript leaves signed.
      unicodePath && { ...unicodePath, nameCrc32: unicodePath.nameCrc32 >>> 0 },
    );
    return { segments, isDirectory, unsafe: isUnsafe };
  },
  encodeEntryName: (path: Path, isDirectory: boolean) => sync(() => zip.encodeEntryName(path, isDirectory)),
};

export const precompressed = { isPrecompressed: (name: PathSegment) => zip.isPrecompressed(name) };

export const extraFields = {
  EXTRA_ZIP64: 0x0001,
  EXTRA_TIMESTAMP: 0x5455,
  MAX_U16: 0xffff,
  MAX_U32: 0xffff_ffff,
  findExtraField: (extra: Uint8Array, id: number) => zip.findExtraField(extra, id),
  applyZip64(extra: Uint8Array, values: Zip64Candidates): Zip64Candidates {
    const found = sync(() =>
      zip.applyZip64(extra, {
        uncompressedSize: BigInt(values.uncompressedSize),
        compressedSize: BigInt(values.compressedSize),
        localHeaderOffset: BigInt(values.localHeaderOffset),
      }),
    );
    return {
      uncompressedSize: Number(found.uncompressedSize),
      compressedSize: Number(found.compressedSize),
      localHeaderOffset: Number(found.localHeaderOffset),
    };
  },
  timestampMtimeMs(extra: Uint8Array): number | undefined {
    const ms = zip.timestampMtimeMs(extra);
    return ms === undefined ? undefined : Number(ms);
  },
  unicodePath: (extra: Uint8Array) => zip.unicodePathField(extra),
};

export const tree = {
  ZipTree: class {
    readonly #tree: number;
    constructor(index: ZipIndex) {
      this.#tree = zip.treeNew(
        index.entries.map((entry) => ({
          rawName: entry.rawName,
          segments: [...entry.segments],
          isUnsafe: entry.unsafe,
          isDirectory: entry.isDirectory,
          isSymlink: entry.isSymlink,
          flags: entry.flags,
          mtimeMs: BigInt(entry.mtimeMs),
          data: toData(entry),
        })),
      );
    }
    get skipped(): number {
      return Number(zip.treeSkipped(this.#tree));
    }
    node(path: Path) {
      const node = zip.treeNode(this.#tree, path);
      return node && toNode(node);
    }
    children(path: Path) {
      return zip.treeChildren(this.#tree, path)?.map(toNode);
    }
  },
};

function toNode({ name, isDirectory, mtimeMs }: Node) {
  const entry = mtimeMs === undefined ? undefined : { mtimeMs: Number(mtimeMs) };
  return isDirectory
    ? { kind: "directory", name, entry, mtimeMs: entry?.mtimeMs }
    : { kind: "file", name, entry };
}

export const writer = {
  ZipWriter: class {
    readonly #write: (chunk: Uint8Array) => Promise<void>;
    readonly #writer: number;
    constructor(write: (chunk: Uint8Array) => Promise<void>, options: ZipWriterOptions = {}) {
      this.#write = write;
      this.#writer = zip.writerNew(options.forceZip64 ?? false);
    }
    get bytesWritten(): number {
      return Number(zip.writerWritten(this.#writer));
    }
    async addDirectory(path: Path, mtimeMs: number): Promise<void> {
      await this.#write(sync(() => zip.writerDirectory(this.#writer, path, BigInt(mtimeMs))));
    }
    async addFile(
      path: Path,
      mtimeMs: number,
      size: number,
      data: AsyncIterable<Uint8Array>,
      { store = false }: AddFileOptions = {},
    ): Promise<void> {
      const at = this.#writer;
      await this.#write(sync(() => zip.writerBegin(at, path, BigInt(mtimeMs), BigInt(size), store)));
      for await (const piece of data) await this.#write(zip.writerData(at, piece));
      await this.#write(sync(() => zip.writerEnd(at)));
    }
    async finish(): Promise<void> {
      await this.#write(zip.writerFinish(this.#writer));
    }
  },
};
