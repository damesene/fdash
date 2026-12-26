import type { RefObject } from "react";
import {
  drawnHeight,
  maxOffset,
  positionAfter,
  positionAt,
  type ScrollPosition,
  type ScrollRange,
} from "./scroll-scale.ts";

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
  #full = 0;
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

  /** The browser scrolled. */
  scrolled(): void {
    const element = this.#viewport.current;
    if (element === null) return;
    this.#keep(this.#read(element));
    // At an end of its way the thumb would stop a wheel although there are more rows.
    const range = this.#rangeOf(element);
    const { top, offset } = this.#now;
    if ((top <= 0 && offset > 0) || (top >= range.maxTop && offset < maxOffset(range))) this.settle();
  }

  /** Scrolling ended: the thumb goes to where the rows are in the whole. The rows stay where they are. */
  settle(): void {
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

  /** The list has other rows, or rows of another height: then the row at the top stays there. */
  resize(count: number, rowHeight: number): void {
    const wasScaled = this.#isScaled();
    const factor = this.#rowHeight === 0 ? 1 : rowHeight / this.#rowHeight;
    this.#full = count * rowHeight;
    this.#rowHeight = rowHeight;
    // Otherwise the browser does what is needed.
    if (factor !== 1 || wasScaled || this.#isScaled()) this.moveTo(this.#now.offset * factor);
  }

  #isScaled(): boolean {
    return drawnHeight(this.#full) < this.#full;
  }

  #read(element: HTMLElement): ScrollPosition {
    return positionAfter(this.#now, element.scrollTop, this.#rangeOf(element));
  }

  /** Asking for an element's height makes the browser lay it out, so only a list that needs it does. */
  #rangeOf(element: HTMLElement): ScrollRange {
    const maxTop = this.#isScaled() ? element.scrollHeight - element.clientHeight : 0;
    return { full: this.#full, maxTop };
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
