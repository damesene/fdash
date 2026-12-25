import type { FramePage } from "@fdash-app/plugin-sdk/web";

/**
 * Where the reader is in the text: the number of characters above the line at the top. A place in the
 * text rather than in pixels, so it holds in a window of another width.
 */

/** A place further on is not gone to: everything before it would have to be read and laid out first. */
const MAX_OFFSET = 16 * 1024 * 1024;

/** What the page saves (`page.saveState`), read back with care: an older version may have saved it. */
export function savedOffset(state: FramePage["state"]): number {
  const offset =
    typeof state === "object" && state !== null && !Array.isArray(state) ? state.offset : undefined;
  return typeof offset === "number" && Number.isInteger(offset) && offset > 0 && offset <= MAX_OFFSET
    ? offset
    : 0;
}

/** The part a place falls in, by the parts' lengths; past the end it is the end. */
export function locate(
  lengths: readonly number[],
  offset: number,
): { readonly part: number; readonly at: number } {
  let before = 0;
  for (const [part, length] of lengths.entries()) {
    if (offset < before + length) return { part, at: offset - before };
    before += length;
  }
  return { part: lengths.length - 1, at: lengths.at(-1) ?? 0 };
}

/** The first of `count` places in a row for which `isAt` holds, as it does for all after it; else `count`. */
export function firstAt(count: number, isAt: (index: number) => boolean): number {
  let low = 0;
  let high = count;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (isAt(middle)) high = middle;
    else low = middle + 1;
  }
  return low;
}

/** The reader of the file, as far as going to a place needs it. */
export interface PlaceReader {
  /** Nothing more can be read now: the file ended, or a read failed. */
  readonly stopped: boolean;
  readonly failed: boolean;
  readMore(): Promise<void>;
}

/** What the reader does to go elsewhere; a press on Retry, outside the text, is none of it. */
const READER_ACTS = ["keydown", "pointerdown", "wheel", "scroll"] as const;

export class TextPlace {
  readonly #scroller: HTMLElement;
  readonly #text: HTMLElement;
  /** Still to be gone to; until then nothing is saved. */
  #wanted: number;

  constructor(scroller: HTMLElement, text: HTMLElement, page: Pick<FramePage, "state" | "saveState">) {
    this.#scroller = scroller;
    this.#text = text;
    this.#wanted = savedOffset(page.state);
    for (const act of READER_ACTS) {
      scroller.addEventListener(
        act,
        () => {
          this.#wanted = 0;
        },
        { passive: true },
      );
    }
    const state = () => ({ offset: this.#offsetAtTop() });
    scroller.addEventListener("scroll", () => page.saveState(state), { passive: true });
  }

  /** Reads as far as the saved place and goes there, unless the reader acts first or a read fails. */
  async restore(reader: PlaceReader): Promise<void> {
    while (this.#wanted > 0 && !reader.stopped && this.#parts().length <= this.#wanted) {
      await reader.readMore();
    }
    // After a failure Retry comes back here.
    if (this.#wanted === 0 || reader.failed) return;
    const line = this.#parts().lineOf(this.#wanted);
    this.#wanted = 0;
    if (line !== undefined) this.#scroller.scrollTop += line.top - this.#scroller.getBoundingClientRect().top;
  }

  /**
   * The characters above the first line in view. Found by where the lines are laid out, not by what is
   * seen at a point: the page may be hidden by the time it is asked.
   */
  #offsetAtTop(): number {
    if (this.#scroller.scrollTop <= 0) return 0;
    const top = this.#scroller.getBoundingClientRect().top + 1;
    const parts = this.#parts();
    return firstAt(parts.length, (offset) => (parts.lineOf(offset)?.bottom ?? top) > top);
  }

  #parts(): TextParts {
    return new TextParts([...this.#text.childNodes].filter((node) => node instanceof Text));
  }
}

/** The text on the page as it is now, in the parts it was read in. */
class TextParts {
  readonly #nodes: readonly Text[];
  readonly #lengths: readonly number[];
  readonly length: number;

  constructor(nodes: readonly Text[]) {
    this.#nodes = nodes;
    this.#lengths = nodes.map((node) => node.length);
    this.length = this.#lengths.reduce((sum, length) => sum + length, 0);
  }

  /** The box of the character at `offset`, as high as its line. */
  lineOf(offset: number): DOMRect | undefined {
    const { part, at } = locate(this.#lengths, offset);
    const node = this.#nodes[part];
    if (node === undefined) return undefined;
    const range = document.createRange();
    range.setStart(node, Math.min(at, Math.max(0, node.length - 1)));
    range.setEnd(node, Math.min(at + 1, node.length));
    return range.getClientRects()[0];
  }
}
