import { fstatSync, openSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createTempDir, type TempDir } from "../test-support/temp-dir.ts";
import { PipeReadStream } from "./pipe-read-stream.ts";

/** A full frame with its header on Windows, whose pipes return whole writes; 256 KiB elsewhere. */
const LARGEST_READ = process.platform === "win32" ? (1 << 20) + 8 : 256 * 1024;

let dir: TempDir | undefined;

afterEach(() => {
  dir?.remove();
  dir = undefined;
});

/** A file of `bytes` bytes, byte n holding n % 251, opened for reading. */
function patternFd(bytes: number): { readonly fd: number; readonly content: Buffer } {
  dir = createTempDir("pipe-read");
  const content = Buffer.alloc(bytes);
  for (let index = 0; index < bytes; index += 1) content[index] = index % 251;
  const path = join(dir.path, "pattern");
  writeFileSync(path, content);
  return { fd: openSync(path, "r"), content };
}

function isClosed(fd: number): boolean {
  try {
    fstatSync(fd);
    return false;
  } catch {
    return true;
  }
}

describe("PipeReadStream", () => {
  it("reads every byte in order as views that never overlap, then closes the descriptor", async () => {
    const { fd, content } = patternFd(3 * (1 << 20) + 12_345);
    const stream = new PipeReadStream(fd);
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(chunk as Buffer);
    expect(Buffer.concat(chunks).equals(content)).toBe(true);
    expect(Math.max(...chunks.map((chunk) => chunk.length))).toBeLessThanOrEqual(LARGEST_READ);
    // Fewer slabs than chunks (one per several full reads), and no byte of a slab handed on twice.
    const ranges = new Map<ArrayBufferLike, [number, number][]>();
    for (const chunk of chunks) {
      const list = ranges.get(chunk.buffer) ?? [];
      list.push([chunk.byteOffset, chunk.byteOffset + chunk.length]);
      ranges.set(chunk.buffer, list);
    }
    expect(ranges.size).toBeLessThan(chunks.length);
    for (const list of ranges.values()) {
      list.sort((a, b) => a[0] - b[0]);
      for (let index = 1; index < list.length; index += 1) {
        expect(list[index]?.[0]).toBeGreaterThanOrEqual(list[index - 1]?.[1] ?? 0);
      }
    }
    await new Promise((resolve) => (stream.closed ? resolve(undefined) : stream.once("close", resolve)));
    expect(isClosed(fd)).toBe(true);
  });

  it("closes the descriptor when destroyed before the end, after its pending read", async () => {
    const { fd } = patternFd(1 << 20);
    const stream = new PipeReadStream(fd);
    const first = await new Promise<Buffer>((resolve) => stream.once("data", resolve));
    expect(first.length).toBeGreaterThan(0);
    stream.destroy();
    await new Promise((resolve) => stream.once("close", resolve));
    expect(isClosed(fd)).toBe(true);
  });
});
