/**
 * The loaded part of the text as the page draws it: blocks of lines in a region the browser scrolls. It knows where each byte
 * is and keeps the text in its place when blocks come and go. What is loaded is decided by `TextWindow`.
 */

import { bytesOfUnits, type TextEncoding, unitsOfBytes } from "./text-encoding.ts";
import type { Block } from "./text-file.ts";
import type { ShownLine } from "./text-lines.ts";

/** A byte of the file, and where the row that has it is, in pixels from the top of the view. */
export interface Place {
  readonly byte: number;
  readonly y: number;
}

/** What `TextWindow` needs of the page. */
export interface TextView {
  /** Of what is seen. */
  readonly height: number;
  readonly blocks: readonly Block[];
  /** How much text is loaded over and under what is seen, in pixels. */
  margins(): { readonly above: number; readonly below: number };
  heightOf(block: Block): number;
  /** How much of a block that is not shown yet will be over the row with `byte`, and how much from there on. */
  measure(block: Block, byte: number): { readonly above: number; readonly below: number };
  /** Lets go the blocks that were measured and are not wanted any more. */
  forgetMeasured(): void;
  /** Shows other blocks, with a place where it is wanted; never anything in between. */
  replace(blocks: readonly Block[], place: Place): void;
  append(block: Block): void;
  prepend(block: Block): void;
  replaceLast(block: Block): void;
  drop(block: Block): void;
  /** Scrolls so that the row with `byte` is `y` pixels under the top. */
  moveTo(place: Place): void;
  /** How far under the top of the view the row with `byte` begins; `undefined` when it is not loaded. */
  topOf(byte: number): number | undefined;
  /** Whether the user selected something in it. */
  isSelected(block: Block): boolean;
}

/** The first of `count` places in a row for which `isAt` holds, as it does for all after it; else `count`. */
function firstAt(count: number, isAt: (index: number) => boolean): number {
  let low = 0;
  let high = count;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (isAt(middle)) high = middle;
    else low = middle + 1;
  }
  return low;
}

interface Drawn {
  readonly block: Block;
  readonly element: HTMLElement;
}

export class DomTextView implements TextView {
  readonly #scroller: HTMLElement;
  readonly #text: HTMLElement;
  readonly #measuring: HTMLElement;
  readonly #encoding: () => TextEncoding;
  #drawn: Drawn[] = [];
  /** Drawn to be measured, shown next. */
  readonly #measured = new Map<Block, HTMLElement>();
  /** Where the reader is, and how far it was scrolled when that was looked up. */
  #place: Place = { byte: 0, y: 0 };
  #placedAt = 0;
  /** Whether a byte that is no text was drawn. */
  hasBroken = false;
  onChanged: () => void = () => undefined;

  constructor(
    { scroller, text, measuring }: { scroller: HTMLElement; text: HTMLElement; measuring: HTMLElement },
    encoding: () => TextEncoding,
  ) {
    this.#measuring = measuring;
    this.#scroller = scroller;
    this.#text = text;
    this.#encoding = encoding;
    scroller.addEventListener("scroll", () => this.onChanged(), { passive: true });
    new ResizeObserver(() => this.keepPlace(() => undefined)).observe(scroller);
  }

  get height(): number {
    return this.#scroller.clientHeight;
  }

  get blocks(): readonly Block[] {
    return this.#drawn.map(({ block }) => block);
  }

  margins(): { readonly above: number; readonly below: number } {
    const { scrollTop, scrollHeight, clientHeight } = this.#scroller;
    return { above: scrollTop, below: scrollHeight - clientHeight - scrollTop };
  }

  heightOf(block: Block): number {
    return this.elementOf(block)?.getBoundingClientRect().height ?? 0;
  }

  elementOf(block: Block): HTMLElement | undefined {
    return this.#drawn.find((drawn) => drawn.block === block)?.element;
  }

  measure(block: Block, byte: number): { readonly above: number; readonly below: number } {
    const element = this.#draw(block);
    this.#measuring.append(element);
    this.#measured.set(block, element);
    const { top, bottom, height } = element.getBoundingClientRect();
    if (byte <= block.from) return { above: 0, below: height };
    if (byte >= block.to) return { above: height, below: 0 };
    const row = this.#topIn({ block, element }, byte) ?? top;
    return { above: row - top, below: bottom - row };
  }

  forgetMeasured(): void {
    this.#measured.clear();
    this.#measuring.replaceChildren();
  }

  replace(blocks: readonly Block[], place: Place): void {
    this.#drawn = blocks.map((block) => ({ block, element: this.#take(block) }));
    this.forgetMeasured();
    this.#text.replaceChildren(...this.#drawn.map(({ element }) => element));
    this.moveTo(place);
  }

  append(block: Block): void {
    const element = this.#take(block);
    this.#drawn.push({ block, element });
    this.#text.append(element);
    this.onChanged();
  }

  prepend(block: Block): void {
    const element = this.#take(block);
    this.#keepingStill(this.#drawn[0]?.element, () => {
      this.#drawn.unshift({ block, element });
      this.#text.prepend(element);
    });
  }

  replaceLast(block: Block): void {
    const element = this.#take(block);
    this.#drawn.pop()?.element.replaceWith(element);
    this.#drawn.push({ block, element });
    this.onChanged();
  }

  drop(block: Block): void {
    const element = this.elementOf(block);
    const still = this.#drawn.at(-1)?.block === block ? this.#drawn[0] : this.#drawn.at(-1);
    this.#keepingStill(still?.element, () => {
      this.#drawn = this.#drawn.filter((drawn) => drawn.block !== block);
      element?.remove();
    });
  }

  isSelected(block: Block): boolean {
    const selection = document.getSelection();
    const element = this.elementOf(block);
    if (selection === null || selection.isCollapsed || selection.rangeCount === 0 || element === undefined)
      return false;
    return selection.getRangeAt(0).intersectsNode(element);
  }

  /** The first row that is seen, and where it is. */
  get place(): Place {
    // Kept while nobody scrolled: without wrap the start of a line is all that can be read back.
    if (this.#scroller.scrollTop === this.#placedAt) return this.#place;
    const byte = this.byteAt(1);
    this.#remember({ byte, y: this.topOf(byte) ?? 0 });
    return this.#place;
  }

  /** Scrolls so that the row with `byte` is `y` pixels under the top. */
  moveTo({ byte, y }: Place): void {
    const top = this.topOf(byte);
    if (top !== undefined) this.#scroller.scrollTop += top - y;
    const reached = this.topOf(byte);
    // Kept to the byte when it is at the top; else the row that is there counts.
    if (reached !== undefined && Math.abs(reached) < 1) this.#remember({ byte, y: reached });
    else this.#placedAt = Number.NaN;
    this.onChanged();
  }

  /** Scrolls sideways when these bytes are not seen, as may be without word wrap. */
  showAcross(from: number, to: number): void {
    const range = this.rangeOf(from, to);
    const line = range?.startContainer.parentElement;
    if (range === undefined || !line) return;
    const { left, right } = range.getBoundingClientRect();
    const view = this.#scroller.getBoundingClientRect();
    // The numbers of the lines lie over the text.
    const free = view.left + Number.parseFloat(getComputedStyle(line).paddingLeft);
    if (left >= free && right <= view.left + this.#scroller.clientWidth) return;
    this.#scroller.scrollLeft += left - free - 0.3 * (view.right - free);
  }

  /** Makes a change of the layout; the same text stays at the top. */
  keepPlace(change: () => void): void {
    const place = this.place;
    change();
    this.moveTo(place);
  }

  /** The first byte of the row that is `y` pixels under the top; behind all that is loaded when there is none. */
  byteAt(y: number): number {
    const at = this.#scroller.getBoundingClientRect().top + y;
    const isUnder = (element: Element | undefined) => (element?.getBoundingClientRect().bottom ?? at) > at;
    const drawn = this.#drawn[firstAt(this.#drawn.length, (index) => isUnder(this.#drawn[index]?.element))];
    if (drawn === undefined) return this.#drawn.at(-1)?.block.to ?? 0;
    const { children } = drawn.element;
    const index = firstAt(children.length, (child) => isUnder(children[child]));
    const [line, element] = [drawn.block.lines[index], children[index]];
    if (line === undefined || element === undefined) return drawn.block.to;
    // The most lines have one row.
    if (element.getBoundingClientRect().top >= at) return line.from;
    const units = firstAt(line.text.length, (unit) => (rowOf(element, unit)?.bottom ?? at + 1) > at);
    return units === 0
      ? line.from
      : line.from + bytesOfUnits(this.#bytesOf(drawn.block, line), units, this.#encoding());
  }

  /** How far under the top of the view the row with `byte` begins; `undefined` when it is not loaded. */
  topOf(byte: number): number | undefined {
    const top = this.#scroller.getBoundingClientRect().top;
    const last = this.#drawn.at(-1);
    if (last !== undefined && byte >= last.block.to) return last.element.getBoundingClientRect().bottom - top;
    const drawn = this.#drawn.find(({ block }) => block.from <= byte && byte < block.to);
    const row = drawn === undefined ? undefined : this.#topIn(drawn, byte);
    return row === undefined ? undefined : row - top;
  }

  #topIn(drawn: Drawn, byte: number): number | undefined {
    const found = this.#findIn(drawn, byte);
    if (found === undefined) return undefined;
    return (rowOf(found.element, found.unit) ?? found.element.getBoundingClientRect()).top;
  }

  /** The text of these bytes, as far as it is loaded. */
  rangeOf(from: number, to: number): Range | undefined {
    const first = this.#find(Math.max(from, this.#drawn[0]?.block.from ?? 0));
    const last = this.#find(Math.min(to, this.#drawn.at(-1)?.block.to ?? 0) - 1);
    if (first === undefined || last === undefined || to <= from) return undefined;
    const range = document.createRange();
    range.setStart(first.text, Math.min(first.unit, first.text.length));
    range.setEnd(last.text, Math.min(last.unitAfter, last.text.length));
    return range;
  }

  #find(byte: number) {
    const drawn =
      this.#drawn[firstAt(this.#drawn.length, (index) => (this.#drawn[index]?.block.to ?? 0) > byte)];
    return drawn === undefined || byte < drawn.block.from ? undefined : this.#findIn(drawn, byte);
  }

  #findIn({ block, element: parent }: Drawn, byte: number) {
    const index = firstAt(block.lines.length, (at) => (block.lines[at]?.to ?? 0) > byte);
    const [line, element] = [block.lines[index], parent.children[index]];
    const text = element?.firstChild;
    if (line === undefined || element === undefined || !(text instanceof Text)) return undefined;
    const bytes = this.#bytesOf(block, line);
    const unit = unitsOfBytes(bytes, byte - line.from, this.#encoding());
    return { element, text, unit, unitAfter: unitsOfBytes(bytes, byte + 1 - line.from, this.#encoding()) };
  }

  #bytesOf(block: Block, line: ShownLine): Uint8Array {
    return block.bytes.subarray(line.from - block.from, line.to - block.from);
  }

  #remember(place: Place): void {
    this.#place = place;
    this.#placedAt = this.#scroller.scrollTop;
  }

  /** Makes a change over or under an element that stays, which does not move on the screen. */
  #keepingStill(element: HTMLElement | undefined, change: () => void): void {
    const place = this.place;
    const before = element?.getBoundingClientRect().top;
    change();
    const after = element?.getBoundingClientRect().top;
    if (before !== undefined && after !== undefined && after !== before)
      this.#scroller.scrollTop += after - before;
    this.#remember(place);
    this.onChanged();
  }

  #take(block: Block): HTMLElement {
    return this.#measured.get(block) ?? this.#draw(block);
  }

  #draw(block: Block): HTMLElement {
    const element = document.createElement("div");
    element.className = "block";
    for (const { text, startsLine } of block.lines) {
      const line = document.createElement("div");
      line.className = startsLine ? "line" : "line goes-on";
      line.textContent = text;
      this.hasBroken ||= text.includes("\ufffd");
      element.append(line);
    }
    return element;
  }
}

/** The box of a character in a line, as high as its row. */
function rowOf(line: Element, unit: number): DOMRect | undefined {
  const text = line.firstChild;
  if (!(text instanceof Text)) return undefined;
  const range = document.createRange();
  range.setStart(text, Math.min(unit, Math.max(0, text.length - 1)));
  range.setEnd(text, Math.min(unit + 1, text.length));
  return range.getClientRects()[0];
}
