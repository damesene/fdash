/**
 * Selecting and copying. "Select all" of a large file takes what is loaded, and a note under the text says so for as long as
 * that is selected.
 */

import { sizeText } from "./shown-text.ts";

/** The loaded part of the text. */
export interface LoadedText {
  readonly text: HTMLElement;
  /** Whether it is all of the file. */
  readonly isWhole: () => boolean;
  readonly loadedBytes: () => number;
  readonly fileBytes: () => number;
}

export class TextSelection {
  readonly #loaded: LoadedText;
  readonly #note: HTMLElement;
  /** The part that was selected as "all", with its size then: what is loaded later is not in it. */
  #all: { readonly range: Range; readonly bytes: number } | undefined;

  constructor(loaded: LoadedText, note: HTMLElement) {
    this.#loaded = loaded;
    this.#note = note;
    document.addEventListener("selectionchange", () => this.look());
    document.addEventListener("copy", (event) => this.#copy(event));
  }

  /** Selects all that is loaded. */
  selectAll(): void {
    const ends = this.#ends();
    if (ends !== undefined)
      document.getSelection()?.setBaseAndExtent(ends.first, 0, ends.last, ends.last.length);
  }

  /** The selected text was let go, as too much would have to stay loaded. */
  dropped(): void {
    document.getSelection()?.removeAllRanges();
    this.#all = undefined;
    this.#say("The selection was too large to keep. Download the file to copy all of it.");
  }

  /** Looks what is selected now; not every browser tells when selected text was taken away. */
  look(): void {
    const range = this.#range();
    if (range === undefined) {
      if (this.#all !== undefined) this.#say("");
      this.#all = undefined;
      return;
    }
    if (this.#all !== undefined && isSame(range, this.#all.range)) return;
    const ends = this.#ends();
    const isAll =
      ends !== undefined &&
      !this.#loaded.isWhole() &&
      range.comparePoint(ends.first, 0) === 0 &&
      range.comparePoint(ends.last, ends.last.length) === 0;
    if (!isAll) {
      this.#all = undefined;
      this.#say("");
      return;
    }
    // Fixed at the text itself: a selection of the element around it would take in what is loaded later.
    const fixed = document.createRange();
    fixed.setStart(ends.first, 0);
    fixed.setEnd(ends.last, ends.last.length);
    const bytes = this.#loaded.loadedBytes();
    this.#all = { range: fixed, bytes };
    if (!isSame(range, fixed)) this.selectAll();
    this.#say(
      `Only the loaded part is selected: ${sizeText(bytes)} of ${sizeText(this.#loaded.fileBytes())}. Download the file to get all of it.`,
    );
  }

  /** Copies the text as it is in the file: without the breaks at which long lines are cut. */
  #copy(event: ClipboardEvent): void {
    // What is selected in a field is copied by the browser; some of them keep a selection of the text beside it.
    if (event.target instanceof HTMLInputElement) return;
    const range = this.#range();
    if (range === undefined || event.clipboardData === null) return;
    event.preventDefault();
    event.clipboardData.setData("text/plain", range.toString());
    if (this.#all !== undefined) this.#say(`Copied ${sizeText(this.#all.bytes)}, not the whole file`);
  }

  /** What is selected of the text; nothing when the selection is elsewhere, in a field for instance. */
  #range(): Range | undefined {
    const selection = document.getSelection();
    if (selection === null || selection.isCollapsed || selection.rangeCount === 0) return undefined;
    const range = selection.getRangeAt(0).cloneRange();
    const { text } = this.#loaded;
    if (!range.intersectsNode(text)) return undefined;
    const all = document.createRange();
    all.selectNodeContents(text);
    // The browser may have selected the header as well.
    if (range.compareBoundaryPoints(Range.START_TO_START, all) < 0) range.setStart(text, 0);
    if (range.compareBoundaryPoints(Range.END_TO_END, all) > 0) range.setEnd(text, text.childNodes.length);
    return range;
  }

  #ends(): { readonly first: Text; readonly last: Text } | undefined {
    const { text } = this.#loaded;
    const first = text.firstElementChild?.firstElementChild?.firstChild;
    const last = text.lastElementChild?.lastElementChild?.firstChild;
    return first instanceof Text && last instanceof Text ? { first, last } : undefined;
  }

  #say(text: string): void {
    if (this.#note.textContent !== text) this.#note.textContent = text;
  }
}

function isSame(one: Range, other: Range): boolean {
  return (
    one.compareBoundaryPoints(Range.START_TO_START, other) === 0 &&
    one.compareBoundaryPoints(Range.END_TO_END, other) === 0
  );
}
