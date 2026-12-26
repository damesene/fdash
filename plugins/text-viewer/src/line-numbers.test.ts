import type { PageText, TextLine } from "@fdash-app/plugin-sdk/web";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FileBytes } from "./file-bytes.ts";
import { LineNumbers, SETTLE_MS } from "./line-numbers.ts";
import { LINE_BYTES, TestFile } from "./testing-files.ts";
import { type Block, TextFile } from "./text-file.ts";

async function numbered(file: TestFile) {
  const text = new TextFile(new FileBytes(file.read));
  await text.open(0);
  let blocks: Block[] = [];
  let answer: (line: TextLine) => void = () => undefined;
  const lines = vi.fn<PageText["lines"]>(
    () =>
      new Promise((resolve) => {
        answer = resolve;
      }),
  );
  const numbers = new LineNumbers({
    blocks: () => blocks,
    start: () => text.start,
    encoding: () => text.encoding,
    text: { lines },
  });
  const load = async (byte: number) => {
    const block = await text.blockAfter(await text.edgeAt(byte));
    if (block !== undefined) blocks = [block];
    numbers.look();
  };
  const answered = async (line: number) => {
    answer({ line, byte: 0, size: file.size });
    await vi.advanceTimersByTimeAsync(0);
  };
  return {
    text,
    numbers,
    lines,
    load,
    answered,
    blocks: () => blocks,
    setBlocks: (next: Block[]) => (blocks = next),
  };
}

describe("LineNumbers", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("counts from the beginning without asking", async () => {
    const { numbers, lines, load } = await numbered(TestFile.numbered(1_000_000));
    numbers.isOn = true;
    await load(0);
    expect(numbers.lineAt(500 * LINE_BYTES)).toBe(501);
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    expect(lines).not.toHaveBeenCalled();
  });

  it("asks once after a jump and counts on from the answer in both directions", async () => {
    const { text, numbers, lines, load, answered, blocks, setBlocks } = await numbered(
      TestFile.numbered(1_000_000),
    );
    numbers.isOn = true;
    await load(500_000 * LINE_BYTES);
    expect(numbers.lineAt(500_000 * LINE_BYTES)).toBeUndefined();
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    expect(numbers.progress).toBe("Counting lines…");
    lines.mock.calls[0]?.[1].onProgress?.({ read: 34, of: 100 });
    expect(numbers.progress).toBe("Counting lines, 34 %");
    const [block] = blocks();
    if (block === undefined) throw new Error("Nothing is loaded");
    const over = await text.blockBefore(block.from);
    const under = await text.blockAfter({ at: block.to, startsLine: true });
    if (over === undefined || under === undefined) throw new Error("Nothing around it");
    // What is added around it meanwhile asks nothing anew.
    setBlocks([over, block, under]);
    numbers.look();
    await answered(500_001);
    expect(lines).toHaveBeenCalledTimes(1);
    expect(numbers.progress).toBeUndefined();
    for (const line of [499_500, 500_000, 500_500, 501_500])
      expect(numbers.lineAt(line * LINE_BYTES)).toBe(line + 1);
    // Still known when the block that was asked for is gone.
    setBlocks([under]);
    numbers.look();
    expect(numbers.lineAt(501_500 * LINE_BYTES)).toBe(501_501);
  });

  it("asks only where the reader stays", async () => {
    const { numbers, lines, load } = await numbered(TestFile.numbered(1_000_000));
    numbers.isOn = true;
    for (let step = 1; step < 20; step += 1) await load(step * 40_000 * LINE_BYTES);
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    expect(lines).toHaveBeenCalledTimes(1);
    expect(lines.mock.calls[0]?.[0]).toEqual({ byte: 760_000 * LINE_BYTES });
    const signal = lines.mock.calls[0]?.[1].signal as AbortSignal;
    await load(40_000 * LINE_BYTES);
    expect(signal.aborted).toBe(true);
  });

  it("gives the rest of a long line the number of its beginning", async () => {
    const { numbers, load, answered } = await numbered(TestFile.of(`one\n${"x".repeat(3_000_000)}\nthree\n`));
    numbers.isOn = true;
    await load(2_000_000);
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    await answered(2);
    expect(numbers.lineAt(2_000_000)).toBe(2);
  });

  it("takes a number that is known from elsewhere", async () => {
    const { numbers, lines, load } = await numbered(TestFile.numbered(1_000_000));
    numbers.isOn = true;
    await load(500_000 * LINE_BYTES);
    numbers.learn(500_000 * LINE_BYTES, 500_001);
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    expect(lines).not.toHaveBeenCalled();
    expect(numbers.lineAt(500_100 * LINE_BYTES)).toBe(500_101);
  });

  it("asks nothing while it is off, nor again where it failed", async () => {
    const { numbers, lines, load } = await numbered(TestFile.numbered(1_000_000));
    await load(500_000 * LINE_BYTES);
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    expect(lines).not.toHaveBeenCalled();
    lines.mockRejectedValue(new Error("no"));
    numbers.isOn = true;
    numbers.look();
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    expect(numbers.progress).toBe("Lines not counted");
    numbers.look();
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    expect(lines).toHaveBeenCalledTimes(1);
  });
});
