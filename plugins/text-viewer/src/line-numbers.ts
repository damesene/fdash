/**
 * The numbers of the lines that are loaded. A number belongs to a line of the file, however many rows it takes. The page counts on from
 * a line it knows; after a jump into the middle of a file it asks fdash, which counts what lies before.
 */

import type { PageText, TextEncoding } from "@fdash-app/plugin-sdk/web";
import { progressText } from "./scan-text.ts";
import type { Block } from "./text-file.ts";

/** The text as far as its numbers need it. */
export interface NumberedText {
  readonly blocks: () => readonly Block[];
  /** Where the text begins in the file. */
  readonly start: () => number;
  readonly encoding: () => TextEncoding;
  readonly text: Pick<PageText, "lines">;
}

/** How long a place has to stay before its number is asked for: a drag passes many. */
export const SETTLE_MS = 150;

/** How many lines of the file begin in a block. */
const beginning = (block: Block) => block.lines.filter((line) => line.startsLine).length;

export class LineNumbers {
  readonly #text: NumberedText;
  /** For each loaded block how many lines begin before it. */
  #before = new Map<Block, number>();
  #isOn = false;
  #asked: { readonly byte: number; readonly stop: AbortController } | undefined;
  #waiting: ReturnType<typeof setTimeout> | undefined;
  /** What is told while the number is not known. */
  #progress: string | undefined;
  /** Where counting failed: it is not tried again there. */
  #failedAt: number | undefined;
  /** Called when a number got known, or counting got on. */
  onChanged: () => void = () => undefined;

  constructor(text: NumberedText) {
    this.#text = text;
  }

  /** Numbers are wanted or not; without them nothing is counted. */
  set isOn(isOn: boolean) {
    this.#isOn = isOn;
    this.#failedAt = undefined;
    if (!isOn) this.#stop();
  }

  /** "Counting lines, 34 %" while that is so. */
  get progress(): string | undefined {
    return this.#progress;
  }

  /** How many lines of the file begin before a loaded block. */
  before(block: Block): number | undefined {
    return this.#before.get(block);
  }

  /** The number of the line that has `byte`, when it is loaded and known. */
  lineAt(byte: number): number | undefined {
    const block = this.#text.blocks().find(({ from, to }) => from <= byte && byte < to);
    const before = block === undefined ? undefined : this.#before.get(block);
    if (block === undefined || before === undefined) return undefined;
    return before + block.lines.filter((line) => line.startsLine && line.from <= byte).length;
  }

  /** The line that begins at `byte` has this number: known from elsewhere. */
  learn(byte: number, line: number): void {
    for (const block of this.#text.blocks()) {
      const index = block.lines.findIndex((each) => each.from === byte && each.startsLine);
      if (index === -1) continue;
      this.#before.set(
        block,
        line - 1 - block.lines.slice(0, index).filter((each) => each.startsLine).length,
      );
      this.look();
      return;
    }
  }

  /** To be called when other text is loaded: works out what follows from what is known, and asks for the rest. */
  look(): void {
    const blocks = this.#text.blocks();
    const [first] = blocks;
    if (!this.#isOn || first === undefined) return;
    const known = new Map<Block, number>();
    if (first.from <= this.#text.start()) known.set(first, 0);
    for (const block of blocks) {
      const before = this.#before.get(block);
      if (before !== undefined) known.set(block, before);
    }
    this.#before = known;
    if (known.size === 0) {
      this.#askSoon(first);
      return;
    }
    this.#stop();
    this.#spread(blocks);
  }

  /** From a block that is known to all the others. */
  #spread(blocks: readonly Block[]): void {
    const from = blocks.findIndex((block) => this.#before.has(block));
    for (let index = from; index > 0; index -= 1) {
      const [block, over] = [blocks[index], blocks[index - 1]];
      if (block !== undefined && over !== undefined)
        this.#before.set(over, (this.#before.get(block) ?? 0) - beginning(over));
    }
    for (let index = 1; index < blocks.length; index += 1) {
      const [block, over] = [blocks[index], blocks[index - 1]];
      if (block !== undefined && over !== undefined)
        this.#before.set(block, (this.#before.get(over) ?? 0) + beginning(over));
    }
  }

  #askSoon(first: Block): void {
    if (this.#asked !== undefined && this.#text.blocks().some(({ from }) => from === this.#asked?.byte))
      return;
    if (this.#failedAt === first.from) return;
    this.#stop();
    this.#waiting = setTimeout(() => void this.#ask(first), SETTLE_MS);
  }

  async #ask(first: Block): Promise<void> {
    const stop = new AbortController();
    this.#asked = { byte: first.from, stop };
    this.#say("Counting lines…");
    try {
      const { line } = await this.#text.text.lines(
        { byte: first.from },
        {
          encoding: this.#text.encoding(),
          signal: stop.signal,
          onProgress: (progress) => this.#say(progressText("Counting lines", progress)),
        },
      );
      if (stop.signal.aborted) return;
      const block = this.#text.blocks().find(({ from }) => from === first.from);
      // The rest of a long line belongs to a line that began before.
      if (block !== undefined) this.#before.set(block, block.lines[0]?.startsLine === true ? line - 1 : line);
      this.#stop();
      this.look();
      this.onChanged();
    } catch {
      if (stop.signal.aborted) return;
      this.#stop();
      this.#failedAt = first.from;
      this.#say("Lines not counted");
    }
  }

  #say(progress: string | undefined): void {
    this.#progress = progress;
    this.onChanged();
  }

  #stop(): void {
    clearTimeout(this.#waiting);
    this.#asked?.stop.abort();
    this.#asked = undefined;
    this.#progress = undefined;
  }
}
