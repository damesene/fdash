import type { RefObject } from "react";
import { isStuck, positionAfter, positionAt, type ScrollPosition, type ScrollRange } from "./scroll-scale.ts";

/** Before anything was scrolled. */
export const AT_START: ScrollPosition = { top: 0, offset: 0 };

/**
 * Where a list of equal rows is scrolled to, counted in pixels of rows also where the browser cannot draw a list that
 * high (`scroll-scale.ts`). It is the only one to read or set the element's `scrollTop`; `report` gets every new position.
 */
export class RowScroll {
  readonly #viewport: RefObject<HTMLElement | null>;
  readonly #report: (position: ScrollPosition) => void;
  #now = AT_START;
  /** Where {@link settle} puts the thumb once the rows are drawn for it. */
  #settling: ScrollPosition | undefined = undefined;
  /** The wheel or a finger moves the list, not its scrollbar. */
  #isByHand = false;
  /** The height of all rows, and how high they are drawn. */
  #full = 0;
  #drawn = 0;
  #rowHeight = 0;

  constructor(viewport: RefObject<HTMLElement | null>, report: (position: ScrollPosition) => void) {
    this.#viewport = viewport;
    this.#report = report;
  }

  /** The pixels of rows above the view, now. */
  offset(): number {
    const element = this.#viewport.current;
    return element === null ? this.#now.offset : this.#read(element).offset;
  }

  moveTo(offset: number): void {
    const element = this.#viewport.current;
    if (element === null) return;
    const position = positionAt(offset, this.#rangeOf(element));
    this.#place(element, position.top);
    // The browser keeps `top` within the list, and may round it.
    const top = element.scrollTop;
    this.#keep({ top, offset: position.top === position.offset ? top : position.offset });
  }

  /** What scrolls from now on: the wheel or a finger, or perhaps the scrollbar. */
  startedBy(by: "hand" | "pointer"): void {
    this.#isByHand = by === "hand";
  }

  /** The browser scrolled. */
  scrolled(): void {
    const element = this.#viewport.current;
    if (element === null) return;
    this.#keep(this.#read(element));
    if (isStuck(this.#now, this.#rangeOf(element))) this.#settle();
  }

  /** Scrolling ended: the thumb goes to where the rows are in the whole. The rows stay where they are. */
  ended(): void {
    this.#settle();
    this.#isByHand = false;
  }

  #settle(): void {
    const element = this.#viewport.current;
    if (element === null) return;
    const position = positionAt(this.offset(), this.#rangeOf(element));
    if (Math.abs(position.top - element.scrollTop) < 1) return;
    this.#settling = position;
    this.#report(position);
  }

  /** The rows are drawn for `position`; moving the thumb only now keeps them from jumping for a moment. */
  drawn(position: ScrollPosition): void {
    const element = this.#viewport.current;
    if (element === null || position !== this.#settling) return;
    this.#settling = undefined;
    this.#place(element, position.top);
    this.#now = { top: element.scrollTop, offset: position.offset };
  }

  /**
   * The list has other rows, rows of another height, or is drawn another number of pixels high: the row at the top
   * stays there.
   */
  resize(count: number, rowHeight: number, drawn: number): void {
    const wasScaled = this.#isScaled();
    const factor = this.#rowHeight === 0 ? 1 : rowHeight / this.#rowHeight;
    this.#full = count * rowHeight;
    this.#drawn = drawn;
    this.#rowHeight = rowHeight;
    // Otherwise the browser does what is needed.
    if (factor !== 1 || wasScaled || this.#isScaled()) this.moveTo(this.#now.offset * factor);
  }

  #isScaled(): boolean {
    return this.#drawn < this.#full;
  }

  #read(element: HTMLElement): ScrollPosition {
    return positionAfter(this.#now, element.scrollTop, this.#rangeOf(element), this.#isByHand);
  }

  /**
   * Asking for an element's height makes the browser lay it out, so only a list that needs it does. What the browser
   * says counts, not what was asked for: it may have cut the list.
   */
  #rangeOf(element: HTMLElement): ScrollRange {
    if (!this.#isScaled()) return { maxTop: 0, maxOffset: 0, view: 0 };
    const { scrollHeight, clientHeight: view } = element;
    // A table has its header in the way, too.
    const above = Math.max(0, scrollHeight - this.#drawn);
    return { maxTop: scrollHeight - view, maxOffset: this.#full + above - view, view };
  }

  #place(element: HTMLElement, top: number): void {
    if (element.scrollTop !== top) element.scrollTop = top;
  }

  #keep(position: ScrollPosition): void {
    if (position.top === this.#now.top && position.offset === this.#now.offset) return;
    this.#now = position;
    this.#settling = undefined;
    this.#report(position);
  }
}
