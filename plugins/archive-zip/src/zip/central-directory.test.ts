import { describe, expect, it } from "vitest";
import { readZipIndex } from "./central-directory.ts";
import { ZipFormatError } from "./errors.ts";
import { FLAG_UTF8 } from "./names.ts";
import { utf8 } from "./test-support/node-apis.ts";
import { buildZip, concat, extraField, memoryReader } from "./test-support/zip-fixture.ts";

const text = (val: string) => ({ tag: "text", val }) as const;

async function indexOf(bytes: Uint8Array, chunkSize?: number) {
  return readZipIndex(memoryReader(bytes).read, bytes.length, chunkSize);
}

function timestamp(seconds: number): Uint8Array {
  const data = new Uint8Array(5);
  data[0] = 1;
  new DataView(data.buffer).setInt32(1, seconds, true);
  return extraField(0x5455, data);
}

async function expectFormatError(promise: Promise<unknown>, message: string | RegExp): Promise<void> {
  const error: unknown = await promise.then(
    () => undefined,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(ZipFormatError);
  expect((error as Error).message).toMatch(message);
}

describe("readZipIndex", () => {
  it("lists stored and deflated entries with sizes, CRCs and offsets", async () => {
    const data = utf8("hello hello hello hello hello");
    const zip = buildZip([
      { name: "a.txt", data },
      { name: "b.txt", data, method: 8 },
    ]);
    const { entries, size } = await indexOf(zip);
    expect(size).toBe(zip.length);
    expect(entries.map((entry) => [entry.segments, entry.method, entry.uncompressedSize])).toEqual([
      [[text("a.txt")], 0, data.length],
      [[text("b.txt")], 8, data.length],
    ]);
    const [a, b] = entries;
    expect(a?.localHeaderOffset).toBe(0);
    expect(a?.compressedSize).toBe(data.length);
    expect(b?.compressedSize).toBeLessThan(data.length);
    expect(b?.localHeaderOffset).toBe(30 + 5 + data.length);
    expect(a?.crc32).toBe(b?.crc32);
    expect(a?.index).toBe(0);
    expect(b?.index).toBe(1);
  });

  it("decodes nested folders, empty folders, UTF-8 and CP437 names", async () => {
    const zip = buildZip([
      { name: "docs/" },
      { name: "docs/empty/" },
      { name: "src/lib/x.ts", data: utf8("x") },
      { name: "příliš/žluť.txt", flags: FLAG_UTF8 },
      { name: Uint8Array.of(0x8e, 0x2e, 0x74, 0x78, 0x74) },
    ]);
    const { entries } = await indexOf(zip);
    expect(entries.map((entry) => [entry.segments, entry.isDirectory])).toEqual([
      [[text("docs")], true],
      [[text("docs"), text("empty")], true],
      [[text("src"), text("lib"), text("x.ts")], false],
      [[text("příliš"), text("žluť.txt")], false],
      [[text("Ä.txt")], false],
    ]);
    expect(entries.every((entry) => !entry.unsafe)).toBe(true);
  });

  it("marks parent references unsafe and keeps the raw name", async () => {
    const { entries } = await indexOf(buildZip([{ name: "../evil.sh" }, { name: "ok" }]));
    expect(entries[0]?.unsafe).toBe(true);
    expect(entries[0]?.rawName).toEqual(utf8("../evil.sh"));
    expect(entries[1]?.unsafe).toBe(false);
  });

  it("reads DOS times as UTC and prefers the extended timestamp", async () => {
    // 2024-03-15 13:45:30: date (44 << 9) | (3 << 5) | 15, time (13 << 11) | (45 << 5) | 15.
    const dos = { dosDate: (44 << 9) | (3 << 5) | 15, dosTime: (13 << 11) | (45 << 5) | 15 };
    const zip = buildZip([
      { name: "dos", ...dos },
      { name: "unix", ...dos, extra: timestamp(1_700_000_000) },
    ]);
    const { entries } = await indexOf(zip);
    expect(entries[0]?.mtimeMs).toBe(Date.UTC(2024, 2, 15, 13, 45, 30));
    expect(entries[1]?.mtimeMs).toBe(1_700_000_000_000);
  });

  it("recognises Unix symbolic links and directories by mode", async () => {
    const unix = 3 << 8;
    const zip = buildZip([
      { name: "link", data: utf8("target"), madeBy: unix, externalAttributes: (0o120777 << 16) >>> 0 },
      { name: "dir-without-slash", madeBy: unix, externalAttributes: (0o040755 << 16) >>> 0 },
      { name: "file", madeBy: unix, externalAttributes: (0o100644 << 16) >>> 0 },
    ]);
    const { entries } = await indexOf(zip);
    expect(entries.map((entry) => [entry.isSymlink, entry.isDirectory])).toEqual([
      [true, false],
      [false, true],
      [false, false],
    ]);
  });

  it("notes encrypted entries", async () => {
    const { entries } = await indexOf(buildZip([{ name: "secret", flags: 1 }]));
    expect(entries[0]?.encrypted).toBe(true);
  });

  it("finds the end record behind an archive comment, even one that looks like a record", async () => {
    const fake = concat(Uint8Array.of(0x50, 0x4b, 0x05, 0x06), new Uint8Array(30));
    const zip = buildZip([{ name: "a", data: utf8("a") }], { comment: concat(utf8("hi "), fake) });
    const { entries } = await indexOf(zip);
    expect(entries.map((entry) => entry.segments)).toEqual([[text("a")]]);
  });

  it("parses the central directory in small chunks", async () => {
    const zip = buildZip(
      Array.from({ length: 50 }, (_, i) => ({ name: `dir/file-${i}.txt`, data: utf8(`${i}`) })),
    );
    const { entries } = await indexOf(zip, 64);
    expect(entries).toHaveLength(50);
    expect(entries[49]?.segments).toEqual([text("dir"), text("file-49.txt")]);
  });

  it("reads ZIP64 extra fields and end records", async () => {
    const data = utf8("zip64 data, zip64 data, zip64 data");
    const zip = buildZip(
      [
        { name: "a", data, zip64: true },
        { name: "b", data, method: 8, zip64: true },
      ],
      { zip64End: true },
    );
    const { entries } = await indexOf(zip);
    expect(entries).toHaveLength(2);
    expect(entries[0]?.uncompressedSize).toBe(data.length);
    expect(entries[0]?.compressedSize).toBe(data.length);
    expect(entries[0]?.localHeaderOffset).toBe(0);
    expect(entries[1]?.uncompressedSize).toBe(data.length);
    expect(entries[1]?.compressedSize).toBeLessThan(data.length);
    expect(entries[1]?.localHeaderOffset).toBeGreaterThan(data.length);
  });
});

describe("readZipIndex on corrupt input", () => {
  it("refuses garbage and empty input", async () => {
    const message = "Not a zip archive: no end of central directory record";
    await expectFormatError(indexOf(new Uint8Array(0)), message);
    await expectFormatError(indexOf(utf8("just some text, not an archive at all")), message);
    await expectFormatError(indexOf(new Uint8Array(100_000).fill(7)), message);
  });

  it("reports an archive with its front cut off as truncated", async () => {
    const zip = buildZip([{ name: "a", data: new Uint8Array(1000) }]);
    await expectFormatError(indexOf(zip.subarray(500)), "The zip archive is truncated");
  });

  it("reports reads that return fewer bytes than the claimed size as truncated", async () => {
    const zip = buildZip([{ name: "a", data: new Uint8Array(10) }]);
    const reader = memoryReader(zip);
    await expectFormatError(readZipIndex(reader.read, zip.length + 10), "The zip archive is truncated");
  });

  it("refuses multi-disk archives", async () => {
    const zip = buildZip([{ name: "a" }]);
    const eocd = zip.length - 22;
    const split = zip.slice();
    split[eocd + 4] = 1;
    await expectFormatError(indexOf(split), "Multi-disk zip archives are not supported");
  });

  it("refuses an entry count the central directory cannot hold", async () => {
    const zip = buildZip([{ name: "a" }]).slice();
    const view = new DataView(zip.buffer);
    view.setUint16(zip.length - 22 + 8, 60_000, true);
    view.setUint16(zip.length - 22 + 10, 60_000, true);
    await expectFormatError(indexOf(zip), /cannot hold 60000 entries/);
  });

  it("refuses ZIP64 values above the safe integer range", async () => {
    const zip = buildZip([{ name: "a" }], { zip64End: true }).slice();
    // The ZIP64 end record starts 22 + 20 + 56 bytes before the end; its entry count is at +32.
    const record = zip.length - 22 - 20 - 56;
    new DataView(zip.buffer).setUint32(record + 32 + 4, 0x0100_0000, true);
    await expectFormatError(indexOf(zip), /too large/);
  });

  it("refuses ZIP64 sentinels without ZIP64 end records", async () => {
    const zip = buildZip([{ name: "a" }]).slice();
    new DataView(zip.buffer).setUint32(zip.length - 22 + 16, 0xffff_ffff, true);
    await expectFormatError(indexOf(zip), /ZIP64 values without/);
  });

  it("refuses a broken central directory record", async () => {
    const zip = buildZip([{ name: "a" }, { name: "b" }]).slice();
    const cdOffset = new DataView(zip.buffer).getUint32(zip.length - 22 + 16, true);
    zip[cdOffset + 46 + 1] = 0; // The second record's signature.
    await expectFormatError(indexOf(zip), /bad central directory record/);
  });

  it("refuses an entry whose data would end past the archive", async () => {
    const zip = buildZip([{ name: "a", data: new Uint8Array(10) }]).slice();
    const cdOffset = new DataView(zip.buffer).getUint32(zip.length - 22 + 16, true);
    new DataView(zip.buffer).setUint32(cdOffset + 20, 1_000_000, true);
    await expectFormatError(indexOf(zip), "The zip archive is truncated");
  });
});

describe("readZipIndex reading cost", () => {
  it("reads only the tail and the central directory of a large archive", async () => {
    const payload = new Uint8Array(64 * 1024).fill(0x41);
    const zip = buildZip(Array.from({ length: 1000 }, (_, i) => ({ name: `files/${i}.bin`, data: payload })));
    const cdOffset = new DataView(zip.buffer).getUint32(zip.length - 22 + 16, true);
    const cdSize = zip.length - 22 - cdOffset;
    const reader = memoryReader(zip);
    const { entries } = await readZipIndex(reader.read, zip.length);
    expect(entries).toHaveLength(1000);
    const tail = 22 + 0xffff;
    expect(reader.reads[0]).toEqual({ offset: zip.length - tail, length: tail });
    expect(reader.reads.slice(1).every((read) => read.offset >= cdOffset)).toBe(true);
    expect(reader.bytesRead()).toBeLessThanOrEqual(tail + cdSize);
    expect(reader.bytesRead()).toBeLessThan(zip.length / 400);
  });
});
