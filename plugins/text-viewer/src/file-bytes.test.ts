import { describe, expect, it } from "vitest";
import { FileBytes, FileReplaced } from "./file-bytes.ts";
import { TestFile } from "./testing-files.ts";

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const SMALL_PARTS = { partBytes: 8, budgetBytes: 24 };

describe("FileBytes", () => {
  it("reads any range in whole parts and only once", async () => {
    const file = TestFile.of("0123456789abcdefghij");
    const bytes = new FileBytes(file.read, SMALL_PARTS);
    expect(text(await bytes.read(6, 18))).toBe("6789abcdefgh");
    expect(file.asked).toEqual([
      { from: 0, to: 8 },
      { from: 8, to: 16 },
      { from: 16, to: 24 },
    ]);
    expect(text(await bytes.read(0, 100))).toBe("0123456789abcdefghij");
    expect(file.asked).toHaveLength(3);
    expect(bytes.size).toBe(20);
  });

  it("keeps no more than its budget of a file of 5 GiB", async () => {
    const file = TestFile.numbered(256_000_000);
    const bytes = new FileBytes(file.read, { partBytes: 1024, budgetBytes: 10 * 1024 });
    for (let step = 0; step < 100; step += 1) {
      await bytes.read(step * 53_000_000, step * 53_000_000 + 3000);
      expect(bytes.held).toBeLessThanOrEqual(10 * 1024);
    }
  });

  it("asks once for a part two want, and again when the first of them gives up", async () => {
    const file = TestFile.of("0123456789");
    const bytes = new FileBytes(file.read, SMALL_PARTS);
    await Promise.all([bytes.read(0, 4), bytes.read(2, 6)]);
    expect(file.asked).toHaveLength(1);
    const first = new AbortController();
    const given = bytes.read(8, 10, first.signal);
    const wanted = bytes.read(8, 10);
    first.abort();
    await expect(given).rejects.toThrow();
    expect(text(await wanted)).toBe("89");
  });

  it("goes on with a file that grew", async () => {
    const file = TestFile.of("0123456789");
    const bytes = new FileBytes(file.read, SMALL_PARTS);
    await bytes.read(0, 10);
    const sizes: number[] = [];
    bytes.onGrown((size) => sizes.push(size));
    file.write("0123456789abcdefgh");
    expect(await bytes.refresh()).toBe(18);
    expect(sizes).toEqual([18]);
    const asked = file.asked.length;
    // What the question brought is not read again.
    expect(text(await bytes.read(8, 16))).toBe("89abcdef");
    expect(file.asked).toHaveLength(asked);
    expect(text(await bytes.read(0, 18))).toBe("0123456789abcdefgh");
  });

  it("notices a file that got shorter or has another content", async () => {
    for (const content of ["01234", "0123456789".replace("9", "x"), "another text that is longer"]) {
      const file = TestFile.of("0123456789");
      const bytes = new FileBytes(file.read, SMALL_PARTS);
      await bytes.read(0, 10);
      file.write(content);
      await expect(bytes.refresh()).rejects.toThrow(FileReplaced);
      expect(text(await bytes.read(0, 100))).toBe(content);
    }
  });

  it("takes another time of the same file for no change, but reads it again", async () => {
    const file = TestFile.of("0123456789abcdefghij");
    const bytes = new FileBytes(file.read, SMALL_PARTS);
    await bytes.read(0, 20);
    file.version = "2";
    expect(await bytes.refresh()).toBe(20);
    const asked = file.asked.length;
    await bytes.read(0, 8);
    expect(file.asked).toHaveLength(asked + 1);
  });

  it("says the size of a file that ends before what is asked for", async () => {
    const file = TestFile.of("0123456789");
    const bytes = new FileBytes(async (from, to) => {
      const answer = await file.read(from, to);
      return answer.bytes.length === 0 ? { ...answer, version: undefined } : answer;
    }, SMALL_PARTS);
    expect(await bytes.read(5000, 6000)).toHaveLength(0);
    expect(bytes.size).toBe(10);
    expect(text(await bytes.read(0, 10))).toBe("0123456789");
    expect(await bytes.look(5000, 6000)).toHaveLength(0);
  });

  it("notices it by any read as well", async () => {
    const file = TestFile.of("0123456789abcdefghijklmnopqrstuvwxyz");
    const bytes = new FileBytes(file.read, SMALL_PARTS);
    await bytes.read(0, 8);
    file.write("9876543210abcdefghijklmnopqrstuvwxyz, and more");
    await expect(bytes.read(16, 24)).rejects.toThrow(FileReplaced);
  });

  it("bears answers of a growing file in any order", async () => {
    const all = "0123456789".repeat(8);
    for (const known of [true, false]) {
      const waiting: (() => void)[] = [];
      let size = 20;
      let isHeld = !known;
      const bytes = new FileBytes(
        (from, to) => {
          const answer = {
            bytes: new TextEncoder().encode(all.slice(from, Math.min(to, size))),
            size,
            version: String(size),
          };
          if (!isHeld) return Promise.resolve(answer);
          return new Promise((resolve) => waiting.push(() => resolve(answer)));
        },
        { partBytes: 8, budgetBytes: 800 },
      );
      if (known) await bytes.read(16, 20);
      isHeld = true;
      const first = bytes.read(0, 8);
      size = 30;
      const second = bytes.read(8, 16);
      size = 40;
      const third = bytes.look(16, 24);
      for (const answer of waiting.reverse()) {
        answer();
        await new Promise((resolve) => setTimeout(resolve));
      }
      expect(text(await first)).toBe("01234567");
      expect(text(await second)).toBe("89012345");
      expect(text(await third)).toBe("67890123");
      expect(bytes.size).toBe(40);
    }
  });
});
