import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { generateBindings } from "../../../apps/plugin-host/src/wasm/bindgen.ts";
import { type CoreModule, webAssembly } from "../../../apps/plugin-host/src/wasm/webassembly.ts";
import type { PathSegment } from "../../../packages/plugin-sdk/src/server.ts";
import type { ReadAt } from "../../../plugins/archive-zip/src/zip/bytes.ts";
import type { EntryRange } from "../../../plugins/archive-zip/src/zip/entry-reader.ts";
import { ZipFormatError } from "../../../plugins/archive-zip/src/zip/errors.ts";
import type { Zip64Candidates } from "../../../plugins/archive-zip/src/zip/extra-fields.ts";
import type { DecodedName, UnicodePath } from "../../../plugins/archive-zip/src/zip/names.ts";
import type { AddFileOptions, ZipWriterOptions } from "../../../plugins/archive-zip/src/zip/writer.ts";
import type { ZipEntry, ZipIndex } from "../../../plugins/archive-zip/src/zip/zip-entry.ts";

/**
 * The zip format in Rust (`../archive-zip/format`) behind the names of the JavaScript modules in
 * `plugins/archive-zip/src/zip`, so that their tests run against it as they are.
 */

const COMPONENT = fileURLToPath(
  new URL("../../../.test-tmp/plugin-zip/plugins/archive-zip-testing/testing.wasm", import.meta.url),
);
const HOST = "fdash:zip-testing/host";
const ZIP = "fdash:zip-testing/zip";

interface Data {
  method: number;
  encrypted: boolean;
  crc32: number;
  compressedSize: bigint;
  uncompressedSize: bigint;
  localHeaderOffset: bigint;
}

interface ZipRecord {
  rawName: Uint8Array;
  segments: PathSegment[];
  isUnsafe: boolean;
  isDirectory: boolean;
  isSymlink: boolean;
  flags: number;
  mtimeMs: bigint;
  data: Data;
}

interface Node {
  name: PathSegment;
  isDirectory: boolean;
  mtimeMs: bigint | undefined;
}

interface Candidates {
  uncompressedSize: bigint;
  compressedSize: bigint;
  localHeaderOffset: bigint;
}

type Path = readonly PathSegment[];

interface Zip {
  readIndex(reader: number, size: bigint, chunk?: bigint): Promise<ZipRecord[]>;
  openEntry(reader: number, data: Data, offset?: bigint, length?: bigint, chunk?: bigint): number;
  next(entry: number): Promise<Uint8Array | undefined>;
  treeNew(records: ZipRecord[]): number;
  treeSkipped(tree: number): bigint;
  treeNode(tree: number, path: Path): Node | undefined;
  treeChildren(tree: number, path: Path): Node[] | undefined;
  writerNew(forceZip64: boolean): number;
  writerWritten(writer: number): bigint;
  writerDirectory(writer: number, path: Path, mtimeMs: bigint): Uint8Array;
  writerBegin(writer: number, path: Path, mtimeMs: bigint, size: bigint, store: boolean): Uint8Array;
  writerData(writer: number, data: Uint8Array): Uint8Array;
  writerEnd(writer: number): Uint8Array;
  writerFinish(writer: number): Uint8Array;
  inflateNew(): number;
  inflatePut(inflate: number, data: Uint8Array): void;
  inflateStep(inflate: number): Uint8Array | undefined;
  inflateEnd(inflate: number): void;
  deflateNew(): number;
  deflatePush(deflate: number, data: Uint8Array): Uint8Array;
  deflateEnd(deflate: number): Uint8Array;
  crc32New(): number;
  crc32Update(crc: number, data: Uint8Array): void;
  crc32Digest(crc: number): number;
  decodeCp437(data: Uint8Array): string;
  toSegment(data: Uint8Array): PathSegment;
  fromSegment(name: PathSegment): Uint8Array | undefined;
  decodeEntryName(
    raw: Uint8Array,
    flags: number,
    unicode?: UnicodePath,
  ): { segments: PathSegment[]; isDirectory: boolean; isUnsafe: boolean };
  encodeEntryName(path: Path, isDirectory: boolean): Uint8Array;
  isPrecompressed(name: PathSegment): boolean;
  findExtraField(extra: Uint8Array, id: number): Uint8Array | undefined;
  applyZip64(extra: Uint8Array, values: Candidates): Candidates;
  timestampMtimeMs(extra: Uint8Array): bigint | undefined;
  unicodePathField(extra: Uint8Array): UnicodePath | undefined;
}

type Failure =
  | { readonly tag: "format"; readonly val: string }
  | { readonly tag: "source" }
  | { readonly tag: "other"; readonly val: string };

/** What the archives of the tests are read with, by number, and how their last read failed. */
const readers: { read: ReadAt; failure?: unknown }[] = [];
const numbers = new Map<ReadAt, number>();

function readerOf(read: ReadAt): number {
  const known = numbers.get(read);
  if (known !== undefined) return known;
  numbers.set(read, readers.length);
  return readers.push({ read }) - 1;
}

const host = {
  async read(at: number, offset: bigint, length: bigint): Promise<Uint8Array> {
    const reader = readers[at];
    try {
      if (reader === undefined) throw new Error("unknown reader");
      return await reader.read(Number(offset), Number(length));
    } catch (error) {
      if (reader !== undefined) reader.failure = error;
      throw Object.assign(new Error("the read failed"), { payload: "" });
    }
  },
};

const zip = await instantiate();

async function instantiate(): Promise<Zip> {
  const bindings = await generateBindings(await readFile(COMPONENT), {
    imports: [`${HOST}#read`],
    exports: [`${ZIP}#read-index`, `${ZIP}#next`],
  });
  const modules = new Map<string, CoreModule>();
  for (const [name, bytes] of bindings.coreModules) modules.set(name, await webAssembly.compile(bytes));
  const glue = (await import(
    `data:text/javascript;base64,${Buffer.from(bindings.glue).toString("base64")}`
  )) as {
    instantiate(core: (name: string) => CoreModule | undefined, imports: object): Record<string, unknown>;
  };
  return glue.instantiate((name) => modules.get(name), { [HOST]: host })[ZIP] as Zip;
}

/** The error the JavaScript module would throw. */
function thrown(error: unknown, reader?: number): unknown {
  if (typeof error !== "object" || error === null || !("payload" in error)) return error;
  const failure = error.payload as Failure | string;
  if (typeof failure === "string") return new Error(failure);
  if (failure.tag === "format") return new ZipFormatError(failure.val);
  if (failure.tag === "other") return new Error(failure.val);
  return reader === undefined ? error : readers[reader]?.failure;
}

function sync<T>(run: () => T): T {
  try {
    return run();
  } catch (error) {
    throw thrown(error);
  }
}

/** One call that waits at a time: the instance does not take a second one meanwhile. */
let last: Promise<unknown> = Promise.resolve();
function waiting<T>(reader: number, run: () => Promise<T>): Promise<T> {
  const done = last.then(run).catch((error: unknown) => {
    throw thrown(error, reader);
  });
  last = done.catch(() => undefined);
  return done;
}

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
