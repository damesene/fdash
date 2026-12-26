/**
 * Which part of a file is loaded: the text around what is seen, and the whole file when it is small. It reads ahead while the
 * reader scrolls and lets go what is far away.
 */

import { BLOCK_BYTES, type Block, type TextFile } from "./text-file.ts";
import type { Edge } from "./text-lines.ts";
import type { TextView } from "./text-view.ts";

export interface TextWindowOptions {
  /** How much text is kept over and under what is seen, in pixels. */
  readonly margin?: number;
  /** With more bytes loaded only one screen is kept on each side: laying out long lines takes long. */
  readonly mostAhead?: number;
  /** More bytes than this are not loaded, selected text included. */
  readonly mostBytes?: number;
  /** Called after each block that is read ahead, so that the page can answer the user in between. */
  readonly pause?: () => Promise<void>;
}

const MARGIN = 8000;
/** More than this is not added at the end but gone to. */
const MOST_ADDED = 256 * 1024;
const MOST_AHEAD = 1024 * 1024;
const MOST_BYTES = 4 * 1024 * 1024;

/** Where to go: `byte` is shown at `fraction` of the height of the view, 0 at its top and 1 at its bottom. */
export interface Target {
  readonly byte: number;
  readonly fraction: number;
}

export class TextWindow {
  readonly #file: TextFile;
  readonly #view: TextView;
  readonly #margin: number;
  readonly #mostAhead: number;
  readonly #mostBytes: number;
  readonly #pause: () => Promise<void>;
  /** Ends the reads for a place that is not wanted any more. */
  #reading = new AbortController();
  #filling: Promise<void> | undefined;
  #going = 0;
  #dragged: Target | undefined;
  #isDragging = false;
  /** Nothing more is read until the user tries again. */
  #failed: { readonly target: Target | undefined } | undefined;
  /** Set while a finger scrolls: text put over what is seen would stop it. */
  isTouched = false;
  /** A read failed: what is shown stays. */
  onFailed: (error: unknown) => void = () => undefined;
  /** Selected text was let go. */
  onSelectionDropped: () => void = () => undefined;

  constructor(file: TextFile, view: TextView, options: TextWindowOptions = {}) {
    this.#file = file;
    this.#view = view;
    this.#margin = options.margin ?? MARGIN;
    this.#mostBytes = options.mostBytes ?? MOST_BYTES;
    this.#mostAhead = Math.min(options.mostAhead ?? MOST_AHEAD, this.#mostBytes);
    this.#pause = options.pause ?? (() => Promise.resolve());
  }

  /** Whether all of the file is loaded. */
  get isWhole(): boolean {
    const { blocks } = this.#view;
    const [first, last] = [blocks[0], blocks.at(-1)];
    if (first === undefined || last === undefined) return this.#file.end <= this.#file.start;
    return first.from <= this.#file.start && last.to >= this.#file.end;
  }

  /** Whether a read failed and was not tried again. */
  get hasFailed(): boolean {
    return this.#failed !== undefined;
  }

  /**
   * Whether the text is scrolled down to `end`, which `goToEnd` answered, or to the end the file has now. What was added since
   * may be loaded under it without the reader having moved.
   */
  isAt(end: number): boolean {
    if (this.isGoing) return false;
    const loaded = this.#view.blocks.at(-1)?.to ?? 0;
    if (loaded >= this.#file.end && this.#view.margins().below < 2) return true;
    const top = loaded >= end ? this.#view.topOf(end) : undefined;
    return top !== undefined && top >= 0 && top <= this.#view.height + 1;
  }

  /** Goes to the end of the file and answers which end that was; what is missing of it is only added when it is little. */
  async goToEnd(): Promise<number> {
    const { blocks } = this.#view;
    const { end } = this.#file;
    const missing = end - (blocks.at(-1)?.to ?? 0);
    if (blocks.length === 0 || missing > MOST_ADDED || this.isGoing) {
      await this.goTo({ byte: end, fraction: 1 });
      return end;
    }
    let reached = 0;
    let isMore = true;
    // To the end known at the start: not on and on with a file that grows faster than it is read.
    while (isMore) {
      // Text under the view may be loaded already, and more is only read when the view is near its end.
      reached = this.#view.blocks.at(-1)?.to ?? 0;
      this.#view.moveTo({ byte: reached, y: 0 });
      if (reached >= end) break;
      await this.fill();
      isMore = (this.#view.blocks.at(-1)?.to ?? 0) > reached;
    }
    return reached;
  }

  /** Whether it is on its way to another place. */
  get isGoing(): boolean {
    return this.#going > 0;
  }

  /**
   * Shows another place of the file, once all that is seen there is read. `false` when it did not get there: the next one was
   * wanted meanwhile, or a read failed.
   */
  async goTo(target: Target): Promise<boolean> {
    this.#reading.abort();
    this.#reading = new AbortController();
    const { signal } = this.#reading;
    this.#going += 1;
    this.#failed = undefined;
    try {
      const blocks = await this.#around(target, signal);
      signal.throwIfAborted();
      this.#view.replace(blocks, { byte: target.byte, y: this.#pixelsOf(target) });
    } catch (error) {
      this.#view.forgetMeasured();
      if (!signal.aborted) this.#fail(error, target);
      return false;
    } finally {
      this.#going -= 1;
    }
    void this.fill();
    return true;
  }

  /** Goes to a place while the bar is dragged: one after another, and what was passed meanwhile is left out. */
  async dragTo(target: Target): Promise<void> {
    this.#dragged = target;
    if (this.#isDragging) return;
    this.#isDragging = true;
    try {
      while (this.#dragged !== undefined) {
        const next = this.#dragged;
        this.#dragged = undefined;
        if (!(await this.goTo(next)) && this.#dragged === undefined) return;
      }
    } finally {
      this.#isDragging = false;
    }
  }

  /** Loads what is missing around what is seen, and lets go the rest. */
  async fill(): Promise<void> {
    if (this.isGoing || this.#failed !== undefined) return;
    const { signal } = this.#reading;
    this.#filling ??= this.#fill(signal).finally(() => {
      this.#filling = undefined;
      // The reader went elsewhere meanwhile.
      if (signal.aborted) void this.fill();
    });
    await this.#filling;
  }

  /** Tries again what failed. */
  async retry(): Promise<void> {
    const failed = this.#failed;
    this.#failed = undefined;
    if (failed?.target !== undefined) await this.goTo(failed.target);
    else await this.fill();
  }

  #fail(error: unknown, target?: Target): void {
    this.#failed = { target };
    this.onFailed(error);
  }

  async #fill(signal: AbortSignal): Promise<void> {
    try {
      while (!signal.aborted && (await this.#step(signal))) await this.#pause();
    } catch (error) {
      if (!signal.aborted) this.#fail(error);
    }
  }

  /** Adds one block where it is missing most; `false` when all is there. */
  async #step(signal: AbortSignal): Promise<boolean> {
    this.#dropFar();
    const { blocks } = this.#view;
    const [first, last] = [blocks[0], blocks.at(-1)];
    if (first === undefined || last === undefined) return false;
    const { above, below } = this.#view.margins();
    const margin = this.#wantedMargin();
    if (last.isOpen && this.#file.end > last.to) {
      // Its last line went on since.
      const block = await this.#file.blockAfter(edgeOf(last), signal);
      if (block === undefined || signal.aborted) return false;
      this.#view.replaceLast(block);
      return true;
    }
    const needsBelow = below < margin && last.to < this.#file.end;
    const needsAbove = above < (this.isTouched ? this.#view.height : margin) && first.from > this.#file.start;
    if (needsBelow && (!needsAbove || below <= above)) {
      const block = await this.#file.blockAfter(behind(last), signal);
      if (block === undefined || signal.aborted) return false;
      this.#view.append(block);
      return true;
    }
    if (!needsAbove) return false;
    const block = await this.#file.blockBefore(first.from, signal);
    if (block === undefined || signal.aborted) return false;
    this.#view.prepend(block);
    return true;
  }

  #wantedMargin(): number {
    if (this.#file.isSmall) return Number.POSITIVE_INFINITY;
    // Room for one more block, or it would come and go for ever.
    return this.#loadedBytes() + BLOCK_BYTES <= this.#mostAhead
      ? this.#margin
      : Math.min(this.#margin, this.#view.height);
  }

  #loadedBytes(): number {
    const { blocks } = this.#view;
    return (blocks.at(-1)?.to ?? 0) - (blocks[0]?.from ?? 0);
  }

  #dropFar(): void {
    if (this.#file.isSmall) return;
    while (this.#dropOne());
  }

  #dropOne(): boolean {
    const { blocks } = this.#view;
    const [first, last] = [blocks[0], blocks.at(-1)];
    if (first === undefined || last === undefined || first === last) return false;
    const { above, below } = this.#view.margins();
    const loaded = this.#loadedBytes();
    const isOver = loaded > this.#mostBytes;
    const margin = loaded > this.#mostAhead ? Math.min(this.#margin, this.#view.height) : this.#margin;
    const far = [
      ...(below - this.#view.heightOf(last) > margin ? [last] : []),
      ...(!this.isTouched && above - this.#view.heightOf(first) > margin ? [first] : []),
    ];
    for (const block of far) {
      const isSelected = this.#view.isSelected(block);
      if (isSelected && !isOver) continue;
      if (isSelected) this.onSelectionDropped();
      this.#view.drop(block);
      return true;
    }
    return false;
  }

  /** The blocks that fill the view with `byte` in its place; all of a small file. */
  async #around({ byte: wanted, fraction }: Target, signal: AbortSignal): Promise<Block[]> {
    const [wantedAbove, wantedBelow] = [fraction * this.#view.height, (1 - fraction) * this.#view.height];
    const edge = await this.#file.edgeAt(wanted, signal);
    // It may have grown up to that place just now, or still end before it.
    const byte = Math.min(wanted, this.#file.end);
    const isAll = this.#file.isSmall;
    const { end } = this.#file;
    // However the file grows and whatever is measured, there is an end to it.
    let room = isAll ? Number.POSITIVE_INFINITY : this.#mostBytes;
    const blocks: Block[] = [];
    let [above, below] = [0, 0];
    const add = (block: Block) => {
      room -= block.to - block.from;
      if (isAll) return;
      const measured = this.#view.measure(block, byte);
      above += measured.above;
      below += measured.below;
    };
    for (
      let from = edge;
      (isAll && from.at < end) || (room > 0 && (from.at <= byte || below < wantedBelow));
    ) {
      const block = await this.#file.blockAfter(from, signal);
      if (block === undefined) break;
      blocks.push(block);
      add(block);
      from = behind(block);
    }
    // At the end of the file there may be less under the place than wanted, so more is seen over it.
    for (let to = edge.at; isAll || (room > 0 && above < wantedAbove + Math.max(0, wantedBelow - below)); ) {
      const block = await this.#file.blockBefore(to, signal);
      if (block === undefined) break;
      blocks.unshift(block);
      add(block);
      to = block.from;
    }
    return blocks;
  }

  /** The very beginning and end are shown with the space around the text. */
  #pixelsOf({ byte, fraction }: Target): number {
    if (byte <= this.#file.start) return this.#view.height;
    return byte >= this.#file.end ? 0 : fraction * this.#view.height;
  }
}

/** Where a block begins, to read it again. */
function edgeOf(block: Block): Edge {
  return { at: block.from, startsLine: block.lines[0]?.startsLine ?? true };
}

/** What comes behind a block. */
function behind(block: Block): Edge {
  return { at: block.to, startsLine: block.lines.at(-1)?.text.endsWith("\n") ?? true };
}
