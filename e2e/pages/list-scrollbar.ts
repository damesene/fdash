import { expect, type Locator } from "@playwright/test";

/** An element as these scripts read it (the e2e code has no DOM types). */
interface Box {
  scrollTop: number;
  readonly scrollHeight: number;
  readonly clientHeight: number;
  getAttribute(name: string): string | null;
  getBoundingClientRect(): { readonly top: number; readonly height: number };
}

/** What a scrollbar says about a list, and what the rows on screen say. */
interface Reading {
  /** The thumb's length and place, as parts of the track. */
  readonly bar: { readonly length: number; readonly start: number };
  readonly rows: { readonly length: number; readonly start: number };
  readonly count: number;
}

/** The scrollbar of a file list against the rows that are really on the screen. */
export class ListScrollbar {
  readonly #list: Locator;

  constructor(list: Locator) {
    this.#list = list;
  }

  async #read(): Promise<Reading> {
    const list = await this.#list.evaluate((element: Box) => ({
      top: element.getBoundingClientRect().top,
      scrollTop: element.scrollTop,
      scrollHeight: element.scrollHeight,
      clientHeight: element.clientHeight,
    }));
    const rows = await this.#list.getByRole("option").evaluateAll((elements: Box[]) =>
      elements.map((element) => ({
        index: Number(element.getAttribute("aria-posinset")) - 1,
        count: Number(element.getAttribute("aria-setsize")),
        top: element.getBoundingClientRect().top,
        height: element.getBoundingClientRect().height,
      })),
    );
    const atTop = rows.find((row) => row.top <= list.top + 0.5 && row.top + row.height > list.top + 0.5);
    if (atTop === undefined) return { bar: { length: 0, start: 0 }, rows: { length: 1, start: 1 }, count: 0 };
    const all = atTop.count * atTop.height;
    return {
      bar: { length: list.clientHeight / list.scrollHeight, start: list.scrollTop / list.scrollHeight },
      rows: {
        length: list.clientHeight / all,
        start: (atTop.index * atTop.height + list.top - atTop.top) / all,
      },
      count: atTop.count,
    };
  }

  /** The thumb is as long, and stands where, as the rows in view are among all `count` (the parent row included). */
  async expectReal(count: number): Promise<void> {
    await expect
      .poll(async () => {
        const { bar, rows, count: shown } = await this.#read();
        const isReal = Math.abs(bar.length - rows.length) < 1e-4 && Math.abs(bar.start - rows.start) < 1e-4;
        return isReal ? shown : JSON.stringify({ bar, rows, shown });
      })
      .toBe(count);
  }

  /** Drags the thumb to a part of its way: 0 is the start, 1 the end. */
  async dragTo(part: number): Promise<void> {
    // Before the rows are there the list has no way to go, and would stay at its start without a word.
    await expect
      .poll(() => this.#list.evaluate((element: Box) => element.scrollHeight > element.clientHeight))
      .toBe(true);
    await this.#list.evaluate((element: Box, to) => {
      element.scrollTop = to * (element.scrollHeight - element.clientHeight);
    }, part);
  }

  /** The thumb stands at a part of its way: 0 is the start, 1 the end. */
  async expectAt(part: number): Promise<void> {
    await expect
      .poll(() =>
        this.#list.evaluate(
          (element: Box) => element.scrollTop / (element.scrollHeight - element.clientHeight),
        ),
      )
      .toBeCloseTo(part, 4);
  }

  /** The names of the drawn rows by their number in the list, from 0. */
  async names(): Promise<ReadonlyMap<number, string>> {
    const rows = await this.#list
      .getByRole("option")
      .evaluateAll((elements: Box[]) =>
        elements.map(
          (element) =>
            [
              Number(element.getAttribute("aria-posinset")) - 1,
              element.getAttribute("aria-label") ?? "",
            ] as const,
        ),
      );
    return new Map(rows);
  }

  /** How much of the list is in view, in pixels. */
  async viewHeight(): Promise<number> {
    return this.#list.evaluate((element: Box) => element.clientHeight);
  }

  /** The list has another height than `before`, and was drawn with it. */
  async expectOtherViewHeight(before: number): Promise<void> {
    await expect.poll(() => this.viewHeight()).not.toBe(before);
    await this.#list.evaluate(nextFrames);
  }

  /** The number of the row at the top of the view, from 0. */
  async topRow(): Promise<number> {
    const { rows, count } = await this.#read();
    return Math.round(rows.start * count);
  }

  /** The last row is wholly in view and nothing comes after it. */
  async expectAtEnd(count: number): Promise<void> {
    await expect
      .poll(async () => {
        const { rows } = await this.#read();
        return Math.round((rows.start + rows.length) * count * 10) / 10;
      })
      .toBe(count);
  }
}

/** What a page draws after a change of size: the change is reported in one frame, and the answer to it is in the next. */
function nextFrames(): Promise<void> {
  const { requestAnimationFrame: next } = globalThis as unknown as {
    requestAnimationFrame: (then: () => void) => void;
  };
  return new Promise((resolve) => next(() => next(resolve)));
}
