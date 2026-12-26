import { describe, expect, it, vi } from "vitest";
import { FileBytes } from "./file-bytes.ts";
import { LINE_BYTES, numberedLine, TestFile } from "./testing-files.ts";
import { type Block, TextFile } from "./text-file.ts";
import type { Place, TextView } from "./text-view.ts";
import { TextWindow } from "./text-window.ts";

const ROW = 10;
const HEIGHT = 400;

/** A view in which each line is one row, without a page. */
class RowView implements TextView {
  readonly height = HEIGHT;
  blocks: Block[] = [];
  selected = new Set<Block>();
  top = 0;
  /** What a user saw: the first line, each time the text was changed. */
  replaced = 0;

  heightOf = (block: Block) => block.lines.length * ROW;
  get #total() {
    return this.blocks.reduce((sum, block) => sum + this.heightOf(block), 0);
  }
  margins = () => ({ above: this.top, below: Math.max(0, this.#total - this.height - this.top) });
  measure(block: Block, byte: number) {
    const above = block.lines.filter((line) => line.to <= byte).length * ROW;
    return { above, below: this.heightOf(block) - above };
  }
  forgetMeasured = () => undefined;
  replace(blocks: readonly Block[], { byte, y }: Place) {
    this.blocks = [...blocks];
    this.replaced += 1;
    this.moveTo({ byte, y });
  }
  scrollTo(top: number) {
    this.top = Math.max(0, Math.min(top, this.#total - this.height));
  }
  append = (block: Block) => void this.blocks.push(block);
  prepend(block: Block) {
    this.blocks.unshift(block);
    this.top += this.heightOf(block);
  }
  replaceLast = (block: Block) => void this.blocks.splice(-1, 1, block);
  drop(block: Block) {
    if (this.blocks[0] === block) this.top -= this.heightOf(block);
    this.blocks = this.blocks.filter((each) => each !== block);
  }
  #over = (byte: number) =>
    this.blocks.flatMap(({ lines }) => lines).filter((line) => line.to <= byte).length * ROW;
  topOf(byte: number) {
    return byte < (this.blocks[0]?.from ?? 0) ? undefined : this.#over(byte) - this.top;
  }
  moveTo({ byte, y }: Place) {
    this.scrollTo(this.#over(byte) - y);
  }
  isSelected = (block: Block) => this.selected.has(block);
  get seen(): string[] {
    const lines = this.blocks.flatMap((block) => block.lines);
    return lines.slice(this.top / ROW, (this.top + this.height) / ROW).map((line) => line.text);
  }
}

async function shown(file: TestFile, options = {}) {
  const bytes = new FileBytes(file.read);
  const text = new TextFile(bytes);
  await text.open(0);
  const view = new RowView();
  const window = new TextWindow(text, view, options);
  return { bytes, text, view, window };
}

describe("TextWindow", () => {
  it("shows any place of a file of 5 GiB with a full view, and keeps text on both sides", async () => {
    const lines = 256_000_000;
    const { text, view, window } = await shown(TestFile.numbered(lines));
    for (const [line, fraction] of [
      [0, 0],
      [123_456_789, 0],
      [123_456_789, 0.5],
      [lines - 1, 0],
      [lines, 1],
      [1, 0.5],
    ] as const) {
      const byte = line * LINE_BYTES;
      expect(await window.goTo({ byte, fraction })).toBe(true);
      expect(view.seen).toHaveLength(HEIGHT / ROW);
      const at = Math.min(Math.max(0, line - (fraction * HEIGHT) / ROW), lines - HEIGHT / ROW);
      expect(view.seen[0]).toBe(numberedLine(at + 1));
      await window.fill();
      expect(view.seen[0]).toBe(numberedLine(at + 1));
      const { above, below } = view.margins();
      if (at > 1000) expect(above).toBeGreaterThanOrEqual(8000);
      if (at < lines - 1000) expect(below).toBeGreaterThanOrEqual(8000);
      expect((view.blocks.at(-1)?.to ?? 0) - (view.blocks[0]?.from ?? 0)).toBeLessThan(512 * 1024);
      expect(text.end).toBe(lines * LINE_BYTES);
    }
  });

  it("goes on for ever in both directions with little text loaded", async () => {
    const { bytes, view, window } = await shown(TestFile.numbered(1_000_000));
    await window.goTo({ byte: 0, fraction: 0 });
    let first = 0;
    for (let step = 0; step < 60; step += 1) {
      view.scrollTo(view.top + 3000);
      first += 300;
      await window.fill();
      expect(view.seen[0]).toBe(numberedLine(first + 1));
      expect(view.blocks.length).toBeLessThan(6);
    }
    for (let step = 0; step < 60; step += 1) {
      view.scrollTo(view.top - 3000);
      first -= 300;
      await window.fill();
      expect(view.seen[0]).toBe(numberedLine(first + 1));
    }
    expect(window.isWhole).toBe(false);
    expect(bytes.held).toBeLessThanOrEqual(16 * 1024 * 1024);
  });

  it("loads all of a small file at once and keeps it", async () => {
    const { view, window } = await shown(TestFile.numbered(20_000));
    await window.goTo({ byte: 9000 * LINE_BYTES, fraction: 0 });
    expect(view.replaced).toBe(1);
    expect(view.seen[0]).toBe(numberedLine(9001));
    expect(window.isWhole).toBe(true);
    await window.fill();
    expect(view.blocks).toHaveLength(20);
  });

  it("keeps no more than the most bytes of very long lines", async () => {
    const file = TestFile.of("x".repeat(12 * 1024 * 1024));
    const mostBytes = 3 * 1024 * 1024;
    const { view, window } = await shown(file, { mostBytes });
    await window.goTo({ byte: 4 * 1024 * 1024, fraction: 0 });
    await window.fill();
    const loaded = () => (view.blocks.at(-1)?.to ?? 0) - (view.blocks[0]?.from ?? 0);
    expect(loaded()).toBeLessThanOrEqual(mostBytes);
    for (let step = 0; step < 20; step += 1) {
      view.scrollTo(view.top + 200);
      await window.fill();
      expect(loaded()).toBeLessThanOrEqual(mostBytes);
      expect(view.seen).toHaveLength(HEIGHT / ROW);
    }
  });

  it("loads little of very long lines, as laying them out takes long", async () => {
    const { view, window } = await shown(TestFile.of("x".repeat(12 * 1024 * 1024)));
    const loaded = () => (view.blocks.at(-1)?.to ?? 0) - (view.blocks[0]?.from ?? 0);
    const jump = window.goTo({ byte: 4 * 1024 * 1024, fraction: 0.5 });
    const replaced = vi.spyOn(view, "replace");
    await jump;
    const [seen = []] = replaced.mock.calls[0] ?? [];
    expect(seen.reduce((sum, { from, to }) => sum + to - from, 0)).toBeLessThanOrEqual(192 * 1024);
    await window.fill();
    expect(loaded()).toBeLessThanOrEqual(1024 * 1024);
  });

  it("goes to the end also when text under the view is loaded already", async () => {
    const file = TestFile.numbered(1_000_000);
    const { bytes, view, window } = await shown(file);
    await window.goToEnd();
    file.size = 1_001_000 * LINE_BYTES;
    file.version += "+";
    await bytes.refresh();
    await window.fill();
    file.size = 1_003_000 * LINE_BYTES;
    file.version += "+";
    await bytes.refresh();
    expect(await window.goToEnd()).toBe(1_003_000 * LINE_BYTES);
    expect(view.seen.at(-1)).toBe(numberedLine(1_003_000));
  });

  it("goes to the next place before all is read ahead", async () => {
    const pauses: (() => void)[] = [];
    const pause = () => new Promise<void>((resolve) => pauses.push(resolve));
    const { view, window } = await shown(TestFile.numbered(1_000_000), { pause });
    await window.goTo({ byte: 100_000 * LINE_BYTES, fraction: 0 });
    await vi.waitFor(() => expect(pauses).toHaveLength(1));
    const append = vi.spyOn(view, "append");
    await window.goTo({ byte: 500_000 * LINE_BYTES, fraction: 0 });
    expect(view.seen[0]).toBe(numberedLine(500_001));
    expect(append).not.toHaveBeenCalled();
  });

  it("goes only to the newest place while the bar is dragged", async () => {
    const { view, window } = await shown(TestFile.numbered(1_000_000));
    await Promise.all(
      Array.from({ length: 50 }, (_, step) =>
        window.dragTo({ byte: step * 10_000 * LINE_BYTES, fraction: 0 }),
      ),
    );
    await vi.waitFor(() => expect(view.seen[0]).toBe(numberedLine(490_001)));
    expect(view.replaced).toBe(2);
  });

  it("goes to the last place wanted when another jump comes meanwhile", async () => {
    const { view, window } = await shown(TestFile.numbered(1_000_000));
    const first = window.goTo({ byte: 500_000 * LINE_BYTES, fraction: 0 });
    const second = window.goTo({ byte: 700_000 * LINE_BYTES, fraction: 0 });
    expect(await Promise.all([first, second])).toEqual([false, true]);
    expect(view.replaced).toBe(1);
    expect(view.seen[0]).toBe(numberedLine(700_001));
  });

  it("keeps selected text until there is too much of it, and says when it lets it go", async () => {
    const { view, window } = await shown(TestFile.numbered(1_000_000), { mostBytes: 256 * 1024 });
    const dropped = vi.fn();
    window.onSelectionDropped = dropped;
    await window.goTo({ byte: 0, fraction: 0 });
    const [first] = view.blocks;
    if (first === undefined) throw new Error("Nothing is shown");
    view.selected.add(first);
    for (let step = 0; step < 6; step += 1) {
      view.scrollTo(view.top + 3000);
      await window.fill();
    }
    expect(view.blocks).toContain(first);
    expect(dropped).not.toHaveBeenCalled();
    for (let step = 0; step < 40; step += 1) {
      view.scrollTo(view.top + 3000);
      await window.fill();
    }
    expect(view.blocks).not.toContain(first);
    expect(dropped).toHaveBeenCalled();
  });

  it("shows the rest of a last line that went on", async () => {
    const file = TestFile.of("one\ntw");
    const { bytes, view, window } = await shown(file);
    await window.goTo({ byte: 0, fraction: 0 });
    file.write("one\ntwo\nthree");
    await bytes.refresh();
    await window.fill();
    expect(view.blocks.flatMap(({ lines }) => lines.map((line) => line.text))).toEqual([
      "one\n",
      "two\n",
      "three",
    ]);
  });

  it("stays at the end of a file that grows, by little and by much", async () => {
    const file = TestFile.numbered(100_000);
    const { bytes, view, window } = await shown(file);
    await window.goTo({ byte: file.size, fraction: 1 });
    let lines = 100_000;
    for (const [added, replaced] of [
      [1, 1],
      [2500, 1],
      [50_000, 2],
    ] as const) {
      expect(window.isAt(bytes.size)).toBe(true);
      lines += added;
      file.size = lines * LINE_BYTES;
      file.version += "+";
      await bytes.refresh();
      expect(window.isAt(bytes.size)).toBe(false);
      await window.goToEnd();
      expect(view.seen.at(-1)).toBe(numberedLine(lines));
      expect(view.replaced).toBe(replaced);
    }
  });

  it("is still at the end it showed when text was added under it, until the reader scrolls up", async () => {
    const file = TestFile.numbered(100_000);
    const { bytes, view, window } = await shown(file);
    await window.goTo({ byte: file.size, fraction: 1 });
    const end = await window.goToEnd();
    file.size += 500 * LINE_BYTES;
    file.version += "+";
    await bytes.refresh();
    await window.fill();
    expect(view.margins().below).toBeGreaterThan(0);
    expect(window.isAt(end)).toBe(true);
    view.scrollTo(view.top - 50);
    expect(window.isAt(end)).toBe(false);
    // Back at the end, by hand.
    view.scrollTo(Number.MAX_SAFE_INTEGER);
    expect(window.isAt(end)).toBe(true);
    // Far behind what was the end, but not at the end: the reader reads there.
    view.scrollTo(view.top - 100);
    expect(window.isAt(end)).toBe(false);
  });

  it("goes to a place behind the end it knew without loading what lies between", async () => {
    const file = TestFile.numbered(400_000);
    const { view, window } = await shown(file);
    await window.goTo({ byte: 0, fraction: 0 });
    file.size = 6_000_000 * LINE_BYTES;
    file.version += "+";
    file.asked.length = 0;
    expect(await window.goTo({ byte: 5_000_000 * LINE_BYTES, fraction: 0 })).toBe(true);
    expect(view.seen[0]).toBe(numberedLine(5_000_001));
    expect(file.asked.length).toBeLessThan(6);
    expect((view.blocks.at(-1)?.to ?? 0) - (view.blocks[0]?.from ?? 0)).toBeLessThan(512 * 1024);
  });

  it("does not load all of a small file that became a large one meanwhile", async () => {
    const file = TestFile.numbered(1000);
    const { view, window } = await shown(file);
    file.size = 6_000_000 * LINE_BYTES;
    file.version += "+";
    expect(await window.goTo({ byte: 5_000_000 * LINE_BYTES, fraction: 0 })).toBe(true);
    expect(view.seen[0]).toBe(numberedLine(5_000_001));
    expect((view.blocks.at(-1)?.to ?? 0) - (view.blocks[0]?.from ?? 0)).toBeLessThan(512 * 1024);
  });

  it("stops after a failed read until it is tried again", async () => {
    const file = TestFile.numbered(1_000_000);
    let isBroken = false;
    const asked = vi.fn();
    const text = new TextFile(
      new FileBytes((from, to, signal) => {
        asked();
        return isBroken ? Promise.reject(new Error("gone")) : file.read(from, to, signal);
      }),
    );
    await text.open(0);
    const view = new RowView();
    const window = new TextWindow(text, view);
    const failed = vi.fn();
    window.onFailed = failed;
    isBroken = true;
    expect(await window.goTo({ byte: 600_000 * LINE_BYTES, fraction: 0 })).toBe(false);
    expect(failed).toHaveBeenCalledTimes(1);
    const count = asked.mock.calls.length;
    await window.fill();
    expect(asked).toHaveBeenCalledTimes(count);
    isBroken = false;
    await window.retry();
    expect(view.seen[0]).toBe(numberedLine(600_001));
  });
});
