import { describe, expect, it } from "vitest";
import { FileBytes } from "./file-bytes.ts";
import { LINE_BYTES, numberedLine, TestFile, utf16 } from "./testing-files.ts";
import { type Block, TextFile } from "./text-file.ts";

const SMALL_BLOCKS = { blockBytes: 64, blockLines: 5 };

async function opened(file: TestFile, at = 0, options = {}): Promise<TextFile> {
  const text = new TextFile(new FileBytes(file.read), options);
  await text.open(at);
  return text;
}

const textOf = (blocks: readonly Block[]) =>
  blocks.flatMap(({ lines }) => lines.map((line) => line.text)).join("");

async function allFrom(text: TextFile, at: number): Promise<Block[]> {
  const edge = await text.edgeAt(at);
  const blocks: Block[] = [];
  let from = edge;
  for (;;) {
    const block = await text.blockAfter(from);
    if (block === undefined) break;
    blocks.push(block);
    from = { at: block.to, startsLine: block.lines.at(-1)?.text.endsWith("\n") ?? true };
  }
  for (;;) {
    const block = await text.blockBefore(blocks[0]?.from ?? text.end);
    if (block === undefined) return blocks;
    blocks.unshift(block);
  }
}

describe("TextFile", () => {
  it("gives the whole text from any place, in both directions", async () => {
    const lines = [
      "first",
      "",
      "čeština, 日本語 😀",
      "x".repeat(200),
      "",
      "Windows",
      "last without a break",
    ].join("\n");
    for (const content of [lines, `${lines}\n`, "", "\n", "\n\n\n"]) {
      const bytes = new TextEncoder().encode(content);
      const text = await opened(TestFile.of(bytes), 0, SMALL_BLOCKS);
      for (let at = 0; at <= bytes.length; at += 1) {
        const blocks = await allFrom(text, at);
        expect(textOf(blocks)).toBe(content);
        for (const [index, block] of blocks.entries()) expect(block.from).toBe(blocks[index - 1]?.to ?? 0);
      }
    }
  });

  it("says which pieces begin a line, wherever it is read from", async () => {
    const content = `one\n${"y".repeat(300)}\nthree\nfour`;
    const text = await opened(TestFile.of(content), 0, SMALL_BLOCKS);
    for (let at = 0; at <= content.length; at += 7) {
      const starts = (await allFrom(text, at)).flatMap(({ lines }) =>
        lines.filter((line) => line.startsLine),
      );
      expect(starts.map((line) => line.from)).toEqual([0, 4, 305, 311]);
    }
  });

  it.each(["le", "be"] as const)("reads UTF-16 %s by its mark, from any place", async (order) => {
    const content = `jedna\r\ndvě 😀\n${"😀".repeat(60)}\n\u0a0a\u0a00\nkonec`;
    const bytes = utf16(content, order);
    const text = await opened(TestFile.of(bytes), 0, SMALL_BLOCKS);
    expect(text.encoding).toBe(`utf-16${order}`);
    expect(text.isBinary).toBe(false);
    for (let at = 0; at <= bytes.length; at += 1)
      expect(textOf(await allFrom(text, at))).toBe(content.replace("\r\n", "\n"));
  });

  it("leaves a UTF-8 mark and carriage returns out, and shows other controls", async () => {
    const text = await opened(TestFile.of("\ufeffone\r\ntwo\rtwo\u0007\r\n"));
    expect(textOf(await allFrom(text, 0))).toBe("one\ntwo␍two␇\n");
    expect(text.start).toBe(3);
  });

  it("cuts a very long line in pieces of 16 KiB between characters", async () => {
    const content = `a${"é".repeat(20_000)}`;
    const text = await opened(TestFile.of(content));
    const lines = (await allFrom(text, 0)).flatMap((block) => block.lines);
    expect(lines.map(({ from, startsLine }) => [from, startsLine])).toEqual([
      [0, true],
      [16_383, false],
      [32_767, false],
    ]);
    expect(lines.map((line) => line.text).join("")).toBe(content);
  });

  it("decides the encoding of a small file by all of it", async () => {
    const broken = new Uint8Array([...new TextEncoder().encode("čeština".repeat(100)), 0xff]);
    expect((await opened(TestFile.of(broken))).encoding).toBe("windows-1252");
    expect((await opened(TestFile.of("čeština"))).encoding).toBe("utf-8");
    const binary = await opened(TestFile.of(new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 0, 1, 2, 0xff])));
    expect(binary.isBinary).toBe(true);
    expect(textOf(await allFrom(binary, 0))).toBe("␡ELF␀␁␂ÿ");
  });

  it("decides the encoding of a large file by the first part that tells it", async () => {
    const size = 4 * 1024 * 1024;
    const plain = (from: number, to: number) =>
      new Uint8Array(to - from).map((_, at) => ((from + at) % 50 === 49 ? 10 : 97));
    const late = 3 * 1024 * 1024;
    const file = new TestFile(size, (from, to) => {
      const bytes = plain(from, to);
      if (late >= from && late < to) bytes[late - from] = 0xe9;
      return bytes;
    });
    const text = await opened(file);
    expect(text.encoding).toBe("utf-8");
    const block = await text.blockAfter(await text.edgeAt(late));
    expect(block === undefined ? "" : textOf([block])).toContain("é");
    expect(text.encoding).toBe("windows-1252");
  });

  it("opens a file of 5 GiB at any place without reading what lies before", async () => {
    const lines = 256_000_000;
    const file = TestFile.numbered(lines);
    const at = 200_000_000 * LINE_BYTES;
    const text = await opened(file, at + 5);
    expect(text.isSmall).toBe(false);
    const edge = await text.edgeAt(at + 5);
    expect(edge).toEqual({ at, startsLine: true });
    const after = await text.blockAfter(edge);
    expect(after?.lines[0]?.text).toBe(numberedLine(200_000_001));
    expect(after?.lines).toHaveLength(1000);
    const before = await text.blockBefore(edge.at);
    expect(before?.lines.at(-1)?.text).toBe(numberedLine(200_000_000));
    expect(file.asked.reduce((sum, { from, to }) => sum + to - from, 0)).toBeLessThan(1024 * 1024);
  });

  it("shows a file whole up to 2 MiB and 20,000 lines", async () => {
    expect((await opened(TestFile.of("a\n".repeat(20_000)))).isSmall).toBe(true);
    expect((await opened(TestFile.of("a\n".repeat(20_001)))).isSmall).toBe(false);
    expect((await opened(TestFile.of("a".repeat(2 * 1024 * 1024)))).isSmall).toBe(true);
    expect((await opened(TestFile.of("a".repeat(2 * 1024 * 1024 + 1)))).isSmall).toBe(false);
  });
});
