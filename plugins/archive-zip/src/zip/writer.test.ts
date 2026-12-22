import { describe, expect, it } from "vitest";
import { readZipIndex } from "./central-directory.ts";
import { readEntry } from "./entry-reader.ts";
import { utf8, zlib } from "./test-support/node-apis.ts";
import { collect, concat, memoryReader, noise } from "./test-support/zip-fixture.ts";
import { ZipTree } from "./tree.ts";
import { ZipWriter, type ZipWriterOptions } from "./writer.ts";

const t = (val: string) => ({ tag: "text", val }) as const;
const text = noise(100_000).map((byte) => 0x61 + (byte % 3));
const binary = noise(5000, 7);
const invalidName = { tag: "bytes", val: "/2Jh" } as const; // 0xFF 0x62 0x61
const MTIME = Date.UTC(2025, 5, 1, 12, 30, 44);

async function* chunks(bytes: Uint8Array, size = 4096): AsyncGenerator<Uint8Array> {
  for (let at = 0; at < bytes.length; at += size) yield bytes.slice(at, at + size);
}

async function writeSample(options?: ZipWriterOptions): Promise<{ zip: Uint8Array; bytesWritten: number }> {
  const parts: Uint8Array[] = [];
  const writer = new ZipWriter(async (chunk) => {
    parts.push(chunk.slice());
  }, options);
  await writer.addDirectory([t("docs")], MTIME);
  await writer.addDirectory([t("docs"), t("empty")], MTIME);
  await writer.addFile([t("docs"), t("žluťoučký.txt")], MTIME, text.length, chunks(text));
  await writer.addFile([t("bin"), t("raw.bin")], MTIME, binary.length, chunks(binary), { store: true });
  await writer.addFile([t("empty.txt")], MTIME, 0, chunks(new Uint8Array(0)));
  await writer.addFile([invalidName], MTIME, 3, chunks(utf8("abc")));
  await writer.finish();
  return { zip: concat(...parts), bytesWritten: writer.bytesWritten };
}

/** Walks the local headers front to back, as a streaming unzip would, without the reader under test. */
function localEntries(
  zip: Uint8Array,
): { name: Uint8Array; flags: number; method: number; data: Uint8Array; crc: number }[] {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const found = [];
  let at = 0;
  while (view.getUint32(at, true) === 0x04034b50) {
    const flags = view.getUint16(at + 6, true);
    const method = view.getUint16(at + 8, true);
    const zip64 = view.getUint16(at + 4, true) === 45;
    const nameLength = view.getUint16(at + 26, true);
    const extraLength = view.getUint16(at + 28, true);
    const name = zip.slice(at + 30, at + 30 + nameLength);
    const start = at + 30 + nameLength + extraLength;
    if ((flags & 8) === 0) {
      found.push({ name, flags, method, data: new Uint8Array(0), crc: 0 });
      at = start;
      continue;
    }
    let end = start;
    while (view.getUint32(end, true) !== 0x08074b50) end++;
    const compressed = zip.slice(start, end);
    const crc = view.getUint32(end + 4, true);
    const size = zip64 ? Number(view.getBigUint64(end + 8, true)) : view.getUint32(end + 8, true);
    expect(size).toBe(compressed.length);
    const data = method === 8 ? zlib.inflateRawSync(compressed) : compressed;
    found.push({ name, flags, method, data, crc });
    at = end + (zip64 ? 24 : 16);
  }
  return found;
}

describe("ZipWriter", () => {
  it("writes archives the reader opens again", async () => {
    const { zip, bytesWritten } = await writeSample();
    expect(bytesWritten).toBe(zip.length);
    const reader = memoryReader(zip);
    const index = await readZipIndex(reader.read, zip.length);
    expect(index.entries.map((entry) => [entry.segments, entry.isDirectory, entry.method])).toEqual([
      [[t("docs")], true, 0],
      [[t("docs"), t("empty")], true, 0],
      [[t("docs"), t("žluťoučký.txt")], false, 8],
      [[t("bin"), t("raw.bin")], false, 0],
      [[t("empty.txt")], false, 0],
      [[invalidName], false, 8],
    ]);
    expect(index.entries.every((entry) => entry.mtimeMs === MTIME)).toBe(true);
    const contents = await Promise.all(index.entries.map((entry) => collect(readEntry(reader.read, entry))));
    expect(contents.slice(2)).toEqual([text, binary, new Uint8Array(0), utf8("abc")]);
    const tree = new ZipTree(index);
    expect(tree.children([])?.map((node) => node.name)).toEqual([
      t("docs"),
      t("bin"),
      t("empty.txt"),
      invalidName,
    ]);
  });

  it("writes local headers, data and descriptors that node:zlib checks", async () => {
    const { zip } = await writeSample();
    const entries = localEntries(zip);
    expect(entries.map((entry) => entry.name)).toEqual([
      utf8("docs/"),
      utf8("docs/empty/"),
      utf8("docs/žluťoučký.txt"),
      utf8("bin/raw.bin"),
      utf8("empty.txt"),
      Uint8Array.of(0xff, 0x62, 0x61),
    ]);
    expect(entries.every((entry) => (entry.flags & 0x800) !== 0)).toBe(true);
    for (const entry of entries.slice(2)) expect(entry.crc).toBe(zlib.crc32(entry.data) >>> 0);
    expect(entries.slice(2).map((entry) => entry.data)).toEqual([
      text,
      binary,
      new Uint8Array(0),
      utf8("abc"),
    ]);
  });

  it("writes DOS times in UTC with even seconds and the exact time in the timestamp field", async () => {
    const { zip } = await writeSample();
    const view = new DataView(zip.buffer);
    expect(view.getUint16(12, true)).toBe((45 << 9) | (6 << 5) | 1);
    expect(view.getUint16(10, true)).toBe((12 << 11) | (30 << 5) | 22);
  });

  it("writes ZIP64 records when forced, and the reader follows them", async () => {
    const { zip } = await writeSample({ forceZip64: true });
    const view = new DataView(zip.buffer);
    expect(view.getUint32(zip.length - 22, true)).toBe(0x06054b50);
    expect(view.getUint16(zip.length - 22 + 10, true)).toBe(0xffff);
    expect(view.getUint32(zip.length - 22 + 16, true)).toBe(0xffff_ffff);
    expect(view.getUint32(zip.length - 22 - 20, true)).toBe(0x07064b50);
    expect(view.getUint32(zip.length - 22 - 20 - 56, true)).toBe(0x06064b50);
    expect(view.getUint16(4, true)).toBe(45);
    const local = localEntries(zip);
    expect(local.slice(2).map((entry) => entry.data)).toEqual([text, binary, new Uint8Array(0), utf8("abc")]);
    const reader = memoryReader(zip);
    const index = await readZipIndex(reader.read, zip.length);
    expect(index.entries).toHaveLength(6);
    const file = index.entries[2];
    if (file === undefined) throw new Error("missing entry");
    expect(file.uncompressedSize).toBe(text.length);
    expect(await collect(readEntry(reader.read, file))).toEqual(text);
  });

  it("writes a ZIP64 local header and descriptor for files announced as huge", async () => {
    const parts: Uint8Array[] = [];
    const writer = new ZipWriter(async (chunk) => {
      parts.push(chunk.slice());
    });
    await writer.addFile([t("big")], MTIME, 0xffff_0000, chunks(text));
    await writer.finish();
    const zip = concat(...parts);
    const view = new DataView(zip.buffer);
    expect(view.getUint16(4, true)).toBe(45);
    expect(view.getUint32(18, true)).toBe(0xffff_ffff);
    expect(localEntries(zip)[0]?.data).toEqual(text);
    const reader = memoryReader(zip);
    const index = await readZipIndex(reader.read, zip.length);
    const entry = index.entries[0];
    if (entry === undefined) throw new Error("missing entry");
    expect(await collect(readEntry(reader.read, entry))).toEqual(text);
    expect(view.getUint32(zip.length - 22 - 20, true)).not.toBe(0x07064b50);
  });

  it("refuses overlapping calls and use after finish", async () => {
    let release = (): void => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const writer = new ZipWriter(() => gate);
    const first = writer.addDirectory([t("a")], MTIME);
    await expect(writer.addDirectory([t("b")], MTIME)).rejects.toThrow("ZipWriter calls must not overlap");
    release();
    await first;
    await writer.finish();
    await expect(writer.addDirectory([t("c")], MTIME)).rejects.toThrow("ZipWriter is finished");
  });

  it("passes on a failure of the data source", async () => {
    const writer = new ZipWriter(async () => undefined);
    const failure = new Error("read failed");
    async function* failing(): AsyncGenerator<Uint8Array> {
      yield utf8("x");
      throw failure;
    }
    await expect(writer.addFile([t("a")], MTIME, 2, failing())).rejects.toBe(failure);
  });
});
