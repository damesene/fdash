/**
 * The two bars of a large file: one for its whole length and one for the width of the lines that are loaded, which the browser
 * scrolls. The browser's own are hidden, as they know only what is loaded.
 */

import { type BarActions, type BarElements, TextBar } from "./text-bar.ts";

export interface BarsElements {
  readonly scroller: HTMLElement;
  readonly down: BarElements;
  readonly across: BarElements;
}

/** The part of a page a press beside the thumb goes. */
const PAGE = 0.9;

export class TextBars {
  readonly #scroller: HTMLElement;
  readonly #elements: BarsElements;
  readonly #down: TextBar;
  readonly #across: TextBar;
  #widest = 0;

  constructor(elements: BarsElements, actions: Omit<BarActions, "onPage">) {
    const { scroller } = elements;
    this.#elements = elements;
    this.#scroller = scroller;
    this.#down = new TextBar("down", elements.down, {
      ...actions,
      onPage: (direction) => scroller.scrollBy({ top: direction * scroller.clientHeight * PAGE }),
    });
    this.#across = new TextBar("across", elements.across, {
      onDrag: (position) => scroller.scrollTo({ left: position * this.#hiddenWidth }),
      onDrop: actions.onDrop,
      onPage: (direction) => scroller.scrollBy({ left: direction * scroller.clientWidth * PAGE }),
      nameOf: (position) => `${String(Math.round(position * 100))} %`,
    });
  }

  get #hiddenWidth(): number {
    return this.#scroller.scrollWidth - this.#scroller.clientWidth;
  }

  /** Shows how far through the file the reader is; without a position the browser's own bars are right. */
  show(position: number | undefined): void {
    const isOwn = position !== undefined;
    this.#scroller.classList.toggle("large", isOwn);
    this.#elements.down.bar.hidden = !isOwn;
    this.#keepWidth(isOwn);
    this.#elements.across.bar.hidden = !isOwn || this.#hiddenWidth < 1;
    if (position === undefined) return;
    this.#down.show(position);
    if (this.#hiddenWidth >= 1) this.#across.show(this.#scroller.scrollLeft / this.#hiddenWidth);
  }

  /** The text stays as wide as its widest line was, or it would jump when that one is let go. */
  #keepWidth(isOwn: boolean): void {
    const isWrapped = !this.#scroller.classList.contains("nowrap");
    const widest = isWrapped || !isOwn ? 0 : Math.max(this.#widest, this.#scroller.scrollWidth);
    if (widest === this.#widest) return;
    this.#widest = widest;
    this.#scroller.style.setProperty("--widest", `${String(widest)}px`);
  }
}
