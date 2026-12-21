import { afterEach, describe, expect, it } from "vitest";
import { deflateRaw, inflateRaw } from "./compression.ts";
import { ZipFormatError } from "./errors.ts";
import { zlib } from "./test-support/node-apis.ts";
import { collect, noise } from "./test-support/zip-fixture.ts";

async function* chunksOf(bytes: Uint8Array, size: number): AsyncGenerator<Uint8Array> {
  for (let at = 0; at < bytes.length; at += size) yield bytes.slice(at, at + size);
}

const text = noise(300_000).map((byte) => 0x61 + (byte % 4));

describe("deflateRaw and inflateRaw", () => {
  it("compress data that node:zlib inflates back", async () => {
    const compressed = await collect(deflateRaw(chunksOf(text, 10_000)));
    expect(compressed.length).toBeLessThan(text.length / 2);
    expect(zlib.inflateRawSync(compressed)).toEqual(text);
  });

  it("inflate data compressed by node:zlib, fed in small chunks", async () => {
    const compressed = zlib.deflateRawSync(text);
    expect(await collect(inflateRaw(chunksOf(compressed, 777)))).toEqual(text);
  });

  it("handle empty input", async () => {
    const compressed = await collect(deflateRaw(chunksOf(new Uint8Array(0), 1)));
    expect(await collect(inflateRaw(chunksOf(compressed, 1)))).toEqual(new Uint8Array(0));
  });

  it("report invalid compressed data as a ZipFormatError", async () => {
    // BFINAL with the reserved block type 11.
    await expect(collect(inflateRaw(chunksOf(Uint8Array.of(0x07, 0, 0, 0), 4)))).rejects.toThrow(
      ZipFormatError,
    );
  });

  it("pass on a failure of the input", async () => {
    const failure = new Error("disk gone");
    async function* failing(): AsyncGenerator<Uint8Array> {
      yield zlib.deflateRawSync(text).subarray(0, 100);
      throw failure;
    }
    await expect(collect(inflateRaw(failing()))).rejects.toBe(failure);
  });

  it("release the input when the consumer stops early", async () => {
    const compressed = zlib.deflateRawSync(noise(2_000_000));
    let released = false;
    let pulled = 0;
    async function* source(): AsyncGenerator<Uint8Array> {
      try {
        for await (const chunk of chunksOf(compressed, 16_384)) {
          pulled++;
          yield chunk;
        }
      } finally {
        released = true;
      }
    }
    for await (const chunk of inflateRaw(source())) {
      expect(chunk.length).toBeGreaterThan(0);
      break;
    }
    expect(released).toBe(true);
    expect(pulled).toBeLessThan(compressed.length / 16_384);
  });
});

describe("a runtime without the Compression Streams API", () => {
  const saved = Reflect.get(globalThis, "DecompressionStream") as unknown;
  afterEach(() => {
    Reflect.set(globalThis, "DecompressionStream", saved);
  });

  it("fails with a clear message", () => {
    Reflect.deleteProperty(globalThis, "DecompressionStream");
    expect(() => inflateRaw(chunksOf(new Uint8Array(1), 1))).toThrow(
      /runtime lacks the Compression Streams API/,
    );
  });
});
