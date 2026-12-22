import { describe, expect, it } from "vitest";
import { readZipIndex } from "./central-directory.ts";
import { readEntry } from "./entry-reader.ts";
import { ZipFormatError } from "./errors.ts";
import { utf8 } from "./test-support/node-apis.ts";
import { buildZip, collect, type FixtureEntry, memoryReader, noise } from "./test-support/zip-fixture.ts";
import type { ZipEntry } from "./zip-entry.ts";

async function open(entries: readonly FixtureEntry[], patch?: (zip: Uint8Array) => void) {
  const zip = buildZip(entries).slice();
  patch?.(zip);
  const reader = memoryReader(zip);
  const index = await readZipIndex(reader.read, zip.length);
  reader.reads.length = 0;
  const entry = (i: number): ZipEntry => {
    const found = index.entries[i];
    if (found === undefined) throw new Error(`no entry ${i}`);
    return found;
  };
  return { zip, reader, index, entry };
}

const data = noise(200_000).map((byte) => 0x30 + (byte % 10));

describe("readEntry", () => {
  it("streams stored and deflated entries", async () => {
    const { reader, entry } = await open([
      { name: "stored", data },
      { name: "deflated", data, method: 8 },
      { name: "empty" },
      { name: "empty-deflated", method: 8 },
    ]);
    expect(await collect(readEntry(reader.read, entry(0)))).toEqual(data);
    expect(await collect(readEntry(reader.read, entry(1), undefined, 4096))).toEqual(data);
    expect(await collect(readEntry(reader.read, entry(2)))).toEqual(new Uint8Array(0));
    expect(await collect(readEntry(reader.read, entry(3)))).toEqual(new Uint8Array(0));
  });

  it("reads data in ranged chunks of the given size", async () => {
    const { reader, entry } = await open([{ name: "stored", data }]);
    const chunks: number[] = [];
    for await (const chunk of readEntry(reader.read, entry(0), undefined, 65_536)) chunks.push(chunk.length);
    expect(chunks).toEqual([65_536, 65_536, 65_536, 200_000 - 3 * 65_536]);
    expect(Math.max(...reader.reads.map((read) => read.length))).toBe(65_536);
  });

  it("reads only the requested part of a stored entry", async () => {
    const { reader, entry } = await open([{ name: "stored", data }]);
    const part = await collect(readEntry(reader.read, entry(0), { offset: 150_000, length: 1000 }));
    expect(part).toEqual(data.subarray(150_000, 151_000));
    const dataReads = reader.reads.slice(1);
    expect(dataReads).toEqual([{ offset: 30 + "stored".length + 150_000, length: 1000 }]);
  });

  it("skips and limits the output of a deflated entry", async () => {
    const { reader, entry } = await open([{ name: "deflated", data, method: 8 }]);
    const read = (range: { offset?: number; length?: number }) =>
      collect(readEntry(reader.read, entry(0), range, 1000));
    expect(await read({ offset: 123_456, length: 5000 })).toEqual(data.subarray(123_456, 128_456));
    expect(await read({ offset: 199_990 })).toEqual(data.subarray(199_990));
    expect(await read({ length: 10 })).toEqual(data.subarray(0, 10));
    expect(await read({ offset: 300_000 })).toEqual(new Uint8Array(0));
    expect(await read({ offset: 5, length: 0 })).toEqual(new Uint8Array(0));
  });

  it("fails a full read with a wrong CRC after the data", async () => {
    const { reader, entry } = await open([
      { name: "stored", data, crc32: 1 },
      { name: "deflated", data, method: 8, crc32: 1 },
    ]);
    for (const i of [0, 1])
      await expect(collect(readEntry(reader.read, entry(i)))).rejects.toThrow(
        "The entry is corrupt (CRC mismatch)",
      );
    const part = await collect(readEntry(reader.read, entry(0), { offset: 0, length: 10 }));
    expect(part).toEqual(data.subarray(0, 10));
  });

  it("fails when a deflated entry inflates to more than its size", async () => {
    const { reader, entry } = await open([{ name: "bomb", data, method: 8 }], (zip) => {
      const view = new DataView(zip.buffer);
      const cdOffset = view.getUint32(zip.length - 22 + 16, true);
      view.setUint32(cdOffset + 24, 1000, true);
    });
    await expect(collect(readEntry(reader.read, entry(0)))).rejects.toThrow(/size mismatch/);
  });

  it("fails on invalid compressed data", async () => {
    const { reader, entry } = await open([{ name: "bad", data, method: 8 }], (zip) => {
      zip[30 + 3] = 0x07; // BFINAL with the reserved block type.
    });
    await expect(collect(readEntry(reader.read, entry(0)))).rejects.toThrow(ZipFormatError);
  });

  it("refuses encrypted entries and unknown methods before reading", async () => {
    const { reader, entry } = await open([
      { name: "secret", data, flags: 1 },
      { name: "bzip2", data, method: 12 },
    ]);
    await expect(collect(readEntry(reader.read, entry(0)))).rejects.toThrow(
      "Encrypted entries are not supported",
    );
    await expect(collect(readEntry(reader.read, entry(1)))).rejects.toThrow(
      "Compression method 12 is not supported",
    );
    expect(reader.reads).toEqual([]);
  });

  it("refuses an entry whose local header is missing", async () => {
    const { reader, entry } = await open([{ name: "a", data }], (zip) => {
      zip[0] = 0;
    });
    await expect(collect(readEntry(reader.read, entry(0)))).rejects.toThrow(/local header is missing/);
  });

  it("leaves no read pending when the consumer stops early", async () => {
    const { reader, entry } = await open([
      { name: "deflated", data: noise(1_000_000), method: 8 },
      { name: "stored", data },
    ]);
    for (const i of [0, 1]) {
      reader.reads.length = 0;
      for await (const chunk of readEntry(reader.read, entry(i), undefined, 16_384)) {
        expect(chunk.length).toBeGreaterThan(0);
        break;
      }
      expect(reader.pending()).toBe(0);
      expect(reader.bytesRead()).toBeLessThan(200_000);
    }
  });

  it("opens a zip stored inside a zip", async () => {
    const inner = buildZip([
      { name: "inner/hello.txt", data: utf8("hello from inside"), method: 8 },
      { name: "inner/raw.bin", data: data.subarray(0, 1000) },
    ]);
    const { reader, entry } = await open([{ name: "nested.zip", data: inner, method: 8 }]);
    const bytes = await collect(readEntry(reader.read, entry(0)));
    expect(bytes).toEqual(inner);
    const innerReader = memoryReader(bytes);
    const innerIndex = await readZipIndex(innerReader.read, bytes.length);
    const hello = innerIndex.entries[0];
    if (hello === undefined) throw new Error("no inner entry");
    expect(hello.segments).toEqual([
      { tag: "text", val: "inner" },
      { tag: "text", val: "hello.txt" },
    ]);
    expect(await collect(readEntry(innerReader.read, hello))).toEqual(utf8("hello from inside"));
  });
});
