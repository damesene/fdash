/** Draws the numbers of the lines beside the text, as CSS counters: they are in no selection, copy or search of the browser. */

import type { LineNumbers } from "./line-numbers.ts";
import type { TextFile } from "./text-file.ts";
import type { DomTextView } from "./text-view.ts";

const LEAST_DIGITS = 3;

const numberFormat = new Intl.NumberFormat();

export class LineColumn {
  readonly #scroller: HTMLElement;
  readonly #file: TextFile;
  readonly #view: DomTextView;
  readonly #numbers: LineNumbers;
  #digits = 0;
  #isOn = false;

  constructor(scroller: HTMLElement, file: TextFile, view: DomTextView, numbers: LineNumbers) {
    this.#scroller = scroller;
    this.#file = file;
    this.#view = view;
    this.#numbers = numbers;
  }

  set isOn(isOn: boolean) {
    this.#isOn = isOn;
    this.#numbers.isOn = isOn;
    this.draw();
  }

  /** The line that begins at `byte` has this number. */
  learn(byte: number, line: number): void {
    this.#numbers.learn(byte, line);
    this.draw();
  }

  /** To be called when other text is loaded or a number got known. */
  draw(): void {
    if (!this.#isOn) return;
    this.#numbers.look();
    this.#widen();
    for (const block of this.#view.blocks) {
      const before = this.#numbers.before(block);
      const element = this.#view.elementOf(block);
      element?.classList.toggle("uncounted", before === undefined);
      element?.style.setProperty("--before", String(before ?? 0));
    }
  }

  /** What the header says: the line at the top, or how far counting is. */
  get detail(): string | undefined {
    if (!this.#isOn) return undefined;
    const line = this.#numbers.lineAt(this.#view.place.byte);
    return line === undefined ? this.#numbers.progress : `Line ${numberFormat.format(line)}`;
  }

  /** The column gets wider for more digits, never narrower: the text beside it would jump. */
  #widen(): void {
    const { blocks } = this.#view;
    const [first, last] = [blocks[0], blocks.at(-1)];
    if (first === undefined || last === undefined) return;
    const lines = blocks.reduce((sum, block) => sum + block.lines.length, 0);
    // As many as the file has when all of it is like the loaded part, so that it seldom has to widen later.
    const likely = (this.#file.end / Math.max(1, last.to - first.from)) * lines;
    const known = (this.#numbers.before(last) ?? 0) + last.lines.length;
    const digits = String(Math.ceil(Math.max(known, likely))).length;
    if (digits <= this.#digits) return;
    this.#digits = Math.max(LEAST_DIGITS, digits);
    this.#view.keepPlace(() => this.#scroller.style.setProperty("--digits", String(this.#digits)));
  }
}
