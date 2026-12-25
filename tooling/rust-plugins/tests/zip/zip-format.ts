import type { PathSegment } from "@fdash-app/plugin-sdk/server";
import { type Data, type Node, readerOf, reading, zip } from "./zip-parts.ts";
import type {
  AddFileOptions,
  DecodedName,
  EntryRange,
  Path,
  ReadAt,
  UnicodePath,
  Zip64Candidates,
  ZipEntry,
  ZipIndex,
  ZipWriterOptions,
} from "./zip-types.ts";

/** The zip format in Rust (`plugins/archive-zip/format`) with the names its tests use. */

export const FLAG_UTF8 = 0x0800;

const toData = (entry: ZipEntry): Data => ({
  method: entry.method,
  encrypted: entry.encrypted,
  crc32: entry.crc32,
  compressedSize: entry.compressedSize,
  uncompressedSize: entry.uncompressedSize,
  localHeaderOffset: entry.localHeaderOffset,
});

export async function readZipIndex(read: ReadAt, size: number, chunkSize?: number): Promise<ZipIndex> {
  const reader = readerOf(read);
  const records = await reading(reader, "readIndex", reader, size, chunkSize);
  const entries = records.map(
    ({ data, isUnsafe, ...record }, index): ZipEntry => ({ index, ...record, unsafe: isUnsafe, ...data }),
  );
  return { entries, size };
}

export async function* readEntry(read: ReadAt, entry: ZipEntry, range: EntryRange = {}, chunkSize?: number) {
  const reader = readerOf(read);
  const open = zip("openEntry", reader, toData(entry), range.offset, range.length, chunkSize);
  for (;;) {
    const piece = await reading(reader, "next", open);
    if (piece === undefined) return;
    yield piece;
  }
}

export async function* inflateRaw(input: AsyncIterable<Uint8Array>) {
  const inflate = zip("inflateNew");
  const step = () => zip("inflateStep", inflate);
  for await (const data of input) {
    zip("inflatePut", inflate, data);
    for (let out = step(); out !== undefined; out = step()) yield out;
  }
  zip("inflateEnd", inflate);
}

export async function* deflateRaw(input: AsyncIterable<Uint8Array>) {
  const deflate = zip("deflateNew");
  for await (const data of input) yield zip("deflatePush", deflate, data);
  yield zip("deflateEnd", deflate);
}

export class Crc32 {
  readonly #crc = zip("crc32New");
  update(bytes: Uint8Array): void {
    zip("crc32Update", this.#crc, bytes);
  }
  digest(): number {
    return zip("crc32Digest", this.#crc);
  }
}

export const decodeCp437 = (bytes: Uint8Array) => zip("decodeCp437", bytes);

export function decodeUtf8(bytes: Uint8Array): string | undefined {
  const name = zip("toSegment", bytes);
  return name.tag === "text" ? name.val : undefined;
}
export const encodeUtf8 = (val: string) => zip("fromSegment", { tag: "text", val });

/** Only names that are not text are written as base64: 0xFF makes any bytes one, in a group of its own. */
export const encodeBase64 = (bytes: Uint8Array) =>
  zip("toSegment", Uint8Array.of(0xff, 0xff, 0xff, ...bytes)).val.slice(4);
export const decodeBase64 = (val: string) => zip("fromSegment", { tag: "bytes", val });

export function decodeEntryName(raw: Uint8Array, flags: number, unicode?: UnicodePath): DecodedName {
  const { segments, isDirectory, isUnsafe } = zip(
    "decodeEntryName",
    raw,
    flags,
    // The test makes a wrong CRC with `^`, which JavaScript leaves signed.
    unicode && { ...unicode, nameCrc32: unicode.nameCrc32 >>> 0 },
  );
  return { segments, isDirectory, unsafe: isUnsafe };
}
export const encodeEntryName = (path: Path, isDirectory: boolean) =>
  zip("encodeEntryName", path, isDirectory);

export const isPrecompressed = (name: PathSegment) => zip("isPrecompressed", name);

export const findExtraField = (extra: Uint8Array, id: number) => zip("findExtraField", extra, id);
export const applyZip64 = (extra: Uint8Array, values: Zip64Candidates) => zip("applyZip64", extra, values);
export const timestampMtimeMs = (extra: Uint8Array) => zip("timestampMtimeMs", extra);
export const unicodePath = (extra: Uint8Array) => zip("unicodePathField", extra);

export class ZipTree {
  readonly #tree: number;
  constructor(index: ZipIndex) {
    this.#tree = zip(
      "treeNew",
      index.entries.map((entry) => ({
        rawName: entry.rawName,
        segments: entry.segments,
        isUnsafe: entry.unsafe,
        isDirectory: entry.isDirectory,
        isSymlink: entry.isSymlink,
        flags: entry.flags,
        mtimeMs: entry.mtimeMs,
        data: toData(entry),
      })),
    );
  }
  get skipped(): number {
    return zip("treeSkipped", this.#tree);
  }
  node(path: Path) {
    const node = zip("treeNode", this.#tree, path);
    return node && toNode(node);
  }
  children(path: Path) {
    return zip("treeChildren", this.#tree, path)?.map(toNode);
  }
}

/** A folder without a record of its own has no `entry`. */
function toNode({ name, isDirectory, mtimeMs }: Node) {
  if (!isDirectory) return { kind: "file", name, entry: { mtimeMs: mtimeMs as number } } as const;
  const entry = mtimeMs === undefined ? undefined : { mtimeMs };
  return { kind: "directory", name, entry, mtimeMs } as const;
}

export class ZipWriter {
  readonly #write: (chunk: Uint8Array) => Promise<void>;
  readonly #writer: number;
  constructor(write: (chunk: Uint8Array) => Promise<void>, options: ZipWriterOptions = {}) {
    this.#write = write;
    this.#writer = zip("writerNew", options.forceZip64 ?? false);
  }
  get bytesWritten(): number {
    return zip("writerWritten", this.#writer);
  }
  async addDirectory(path: Path, mtimeMs: number): Promise<void> {
    await this.#write(zip("writerDirectory", this.#writer, path, mtimeMs));
  }
  async addFile(
    path: Path,
    mtimeMs: number,
    size: number,
    data: AsyncIterable<Uint8Array>,
    { store = false }: AddFileOptions = {},
  ): Promise<void> {
    await this.#write(zip("writerBegin", this.#writer, path, mtimeMs, size, store));
    for await (const piece of data) await this.#write(zip("writerData", this.#writer, piece));
    await this.#write(zip("writerEnd", this.#writer));
  }
  async finish(): Promise<void> {
    await this.#write(zip("writerFinish", this.#writer));
  }
}
