import { afterEach, describe, expect, it } from "vitest";
import { inflateRaw } from "./compression.ts";

async function* chunksOf(bytes: Uint8Array, size: number): AsyncGenerator<Uint8Array> {
  for (let at = 0; at < bytes.length; at += size) yield bytes.slice(at, at + size);
}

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
