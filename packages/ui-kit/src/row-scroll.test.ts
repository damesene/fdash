import { describe, expect, it } from "vitest";
import { listMetrics } from "./density.ts";
import { RowScroll } from "./row-scroll.ts";
import { drawnHeight, type ScrollPosition } from "./scroll-scale.ts";

const VIEW = 800;
const MILLION = 1_000_000;
const HEIGHTS = [
  listMetrics("fine", "compact").rowHeight,
  listMetrics("coarse", "compact").twoLineRowHeight,
  listMetrics("coarse", "comfortable").twoLineRowHeight,
];

/** A list as a browser has it: `scrollTop` stays within what is drawn. */
class List {
  scrollHeight = 0;
  readonly clientHeight = VIEW;
  #top = 0;
  /** What the rows were last drawn for. */
  drawn: ScrollPosition = { top: 0, offset: 0 };
  readonly scroll = new RowScroll({ current: this as unknown as HTMLElement }, (position) => {
    this.drawn = position;
  });
  #rowHeight = 0;

  get scrollTop(): number {
    return this.#top;
  }

  set scrollTop(top: number) {
    this.#top = Math.min(Math.max(top, 0), this.scrollHeight - this.clientHeight);
  }

  show(count: number, rowHeight: number): this {
    this.#rowHeight = rowHeight;
    this.scrollHeight = Math.max(VIEW, drawnHeight(count * rowHeight));
    this.scrollTop = this.#top;
    this.scroll.resize(count, rowHeight);
    return this;
  }

  /** The user scrolls: the thumb to a place, or a step of the wheel. */
  user(top: number): this {
    this.scrollTop = top;
    this.scroll.scrolled();
    this.scroll.drawn(this.drawn);
    return this;
  }

  end(): this {
    this.scroll.settle();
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
    for (let step = 0; step < 500 && list.last < MILLION; step += 1) {
      list.user(list.scrollTop + 120);
      expect(list.first - before).toBeLessThanOrEqual(120 / rowHeight + 0.2);
      before = list.first;
    }
    expect(list.last).toBeCloseTo(MILLION, 3);
    expect(list.end().thumb).toBeCloseTo(1, 6);
  });

  it("puts the thumb right once scrolling ended, and the rows stay", () => {
    const list = new List().show(MILLION, rowHeight).user(3_000_000);
    for (let step = 0; step < 100; step += 1) list.user(list.scrollTop + 120);
    const { first } = list;
    list.end();
    expect(list.first).toBe(first);
    expect(list.thumb).toBeCloseTo((first * rowHeight) / (MILLION * rowHeight - VIEW), 6);
    // The browser reports the thumb's move as scrolling: it is none.
    list.scroll.scrolled();
    expect(list.first).toBe(first);
  });

  it("keeps the row at the top when a reload finds more or fewer files", () => {
    const list = new List().show(MILLION, rowHeight);
    list.scroll.moveTo(400_000 * rowHeight);
    list.show(2 * MILLION, rowHeight);
    expect(list.first).toBeCloseTo(400_000, 3);
    expect(list.thumb).toBeCloseTo(0.2, 3);
    list.show(500_000, rowHeight);
    expect(list.first).toBeCloseTo(400_000, 3);
    expect(list.thumb).toBeCloseTo(0.8, 2);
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
