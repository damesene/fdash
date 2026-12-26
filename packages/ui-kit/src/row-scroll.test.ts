import { describe, expect, it } from "vitest";
import { listMetrics } from "./density.ts";
import { RowScroll } from "./row-scroll.ts";
import { mostDrawn, type ScrollPosition } from "./scroll-scale.ts";

const VIEW = 800;
const MILLION = 1_000_000;
const HEIGHTS = [
  listMetrics("fine", "compact").rowHeight,
  listMetrics("coarse", "compact").twoLineRowHeight,
  listMetrics("coarse", "comfortable").twoLineRowHeight,
];

/** A list as a browser has it: `scrollTop` stays within what is drawn, which the browser may cut. */
class List {
  readonly #ratio: number;
  readonly #cut: number;
  scrollHeight = 0;
  readonly clientHeight = VIEW;
  #top = 0;
  /** What the rows were last drawn for. */
  drawn: ScrollPosition = { top: 0, offset: 0 };
  readonly scroll = new RowScroll({ current: this as unknown as HTMLElement }, (position) => {
    this.drawn = position;
  });
  #rowHeight = 0;

  constructor(ratio = 1, cut = Number.POSITIVE_INFINITY) {
    this.#ratio = ratio;
    this.#cut = cut;
  }

  get scrollTop(): number {
    return this.#top;
  }

  set scrollTop(top: number) {
    this.#top = Math.min(Math.max(top, 0), this.scrollHeight - this.clientHeight);
  }

  show(count: number, rowHeight: number): this {
    this.#rowHeight = rowHeight;
    const drawn = Math.min(count * rowHeight, mostDrawn(this.#ratio));
    this.scrollHeight = Math.max(VIEW, Math.min(drawn, this.#cut));
    this.scrollTop = this.#top;
    this.scroll.resize(count, rowHeight, drawn);
    return this;
  }

  /** A notch of the wheel, with the pause after it. */
  notch(by: number): this {
    this.scroll.startedBy("hand");
    return this.user(this.scrollTop + by).end();
  }

  /** The user scrolls: the thumb to a place, or a step of the wheel. */
  user(top: number): this {
    this.scrollTop = top;
    this.scroll.scrolled();
    this.scroll.drawn(this.drawn);
    return this;
  }

  end(): this {
    this.scroll.ended();
    this.scroll.drawn(this.drawn);
    return this;
  }

  get maxTop(): number {
    return this.scrollHeight - VIEW;
  }

  /** The rows at both edges of the view. */
  get first(): number {
    return this.scroll.offset() / this.#rowHeight;
  }

  get last(): number {
    return (this.scroll.offset() + VIEW) / this.#rowHeight;
  }

  /** Where the thumb is, as a part of its way. */
  get thumb(): number {
    return this.scrollTop / this.maxTop;
  }
}

/** To a pixel of the scrollbar: near the ends the thumb moves as the rows do. */
function expectThumb(list: List, part: number): void {
  expect(Math.abs(list.thumb - part) * VIEW).toBeLessThan(1);
}

describe.each(HEIGHTS)("a list of rows of %i px", (rowHeight) => {
  it.each([10_000, 200_000, MILLION, 5 * MILLION])(
    "of %i rows ends at its last row, and the middle of the way is its middle",
    (count) => {
      const list = new List().show(count, rowHeight);
      list.user(list.maxTop);
      expect(list.last).toBeCloseTo(count, 3);
      list.user(list.maxTop / 2);
      expect((list.first + list.last) / 2).toBeCloseTo(count / 2, 3);
      list.user(0);
      expect(list.first).toBe(0);
    },
  );

  it("scrolls by the wheel row by row to the very end, though the thumb gets there first", () => {
    const list = new List().show(MILLION, rowHeight);
    list.scroll.moveTo(MILLION * rowHeight - VIEW - 40_000);
    let before = list.first;
    for (let step = 0; step < Math.ceil(40_000 / 120) + 1 && list.last < MILLION; step += 1) {
      list.user(list.scrollTop + 120);
      expect(list.first - before).toBeLessThanOrEqual(120 / rowHeight + 0.2);
      before = list.first;
    }
    expect(list.last).toBeCloseTo(MILLION, 3);
    expect(list.end().thumb).toBeCloseTo(1, 6);
  });

  it.each([300_000, MILLION, 5 * MILLION])(
    "of %i rows takes a notch of the wheel for what it is up to both ends",
    (count) => {
      const list = new List().show(count, rowHeight);
      for (const from of [1200, 12_000]) {
        list.scroll.moveTo(count * rowHeight - VIEW - from);
        for (let step = 0; step < from / 120; step += 1) list.notch(120);
        expect(list.last).toBeCloseTo(count, 3);
        list.scroll.moveTo(from);
        for (let step = 0; step < from / 120; step += 1) list.notch(-120);
        expect(list.first).toBe(0);
      }
    },
  );

  it("moves by a long step of a fling whose frames were left out, and jumps with the thumb", () => {
    const list = new List().show(MILLION, rowHeight).user(3_000_000).end();
    const { first } = list;
    list.scroll.startedBy("hand");
    list.user(list.scrollTop + 900);
    expect(list.first - first).toBeCloseTo(900 / rowHeight, 3);
    list.scroll.startedBy("pointer");
    list.user(list.maxTop / 4);
    expect(list.first / MILLION).toBeCloseTo(0.25, 2);
    // The fling is over: what comes next may be the scrollbar, also where a press on it is not told.
    list.scroll.startedBy("hand");
    list.end().user(list.maxTop / 2);
    expect(list.first / MILLION).toBeCloseTo(0.5, 2);
  });

  it.each([1, 3, 5, 25])("reaches the last row at %i pixels of the device to one", (ratio) => {
    for (const count of [150_000, 285_000, 300_000, MILLION]) {
      const list = new List(ratio, 2 ** 25 / ratio).show(count, rowHeight);
      list.user(list.maxTop);
      expect(list.last).toBeCloseTo(count, 3);
    }
  });

  it("reaches the last row where the browser cuts the list lower than expected", () => {
    const list = new List(1, 2_000_000).show(MILLION, rowHeight);
    list.user(list.maxTop);
    expect(list.last).toBeCloseTo(MILLION, 3);
    list.user(list.maxTop / 2);
    expect((list.first + list.last) / 2).toBeCloseTo(MILLION / 2, 3);
  });

  it("puts the thumb right once scrolling ended, and the rows stay", () => {
    const list = new List().show(MILLION, rowHeight).user(3_000_000);
    for (let step = 0; step < 100; step += 1) list.user(list.scrollTop + 120);
    const { first } = list;
    list.end();
    expect(list.first).toBe(first);
    expectThumb(list, (first * rowHeight) / (MILLION * rowHeight - VIEW));
    // The browser reports the thumb's move as scrolling: it is none.
    list.scroll.scrolled();
    expect(list.first).toBe(first);
  });

  it("keeps the row at the top when a reload finds more or fewer files", () => {
    const list = new List().show(MILLION, rowHeight);
    list.scroll.moveTo(400_000 * rowHeight);
    list.show(2 * MILLION, rowHeight);
    expect(list.first).toBeCloseTo(400_000, 3);
    expectThumb(list, 0.2);
    list.show(500_000, rowHeight);
    expect(list.first).toBeCloseTo(400_000, 3);
    expectThumb(list, 0.8);
  });

  it("shows the end of what a filter left, where the view was further down", () => {
    const list = new List().show(MILLION, rowHeight);
    list.scroll.moveTo(900_000 * rowHeight);
    list.show(1000, rowHeight);
    expect(list.last).toBeCloseTo(1000, 3);
    expect(list.scrollTop).toBe(1000 * rowHeight - VIEW);
  });
});

it.each([1000, MILLION])("keeps the row at the top when the rows of %i get another height", (count) => {
  const [low = 0, , high = 0] = HEIGHTS;
  const list = new List().show(count, low);
  list.user(list.maxTop / 2);
  const { first } = list;
  expect(list.show(count, high).first).toBeCloseTo(first, 3);
  expect(list.thumb).toBeCloseTo(0.5, 1);
  expect(list.show(count, low).first).toBeCloseTo(first, 3);
});
