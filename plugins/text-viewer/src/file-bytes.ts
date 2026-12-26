/**
 * The bytes of a file, read in parts as they are needed and kept within a budget, so that a file of any size takes little
 * memory. It also sees by the answers that the file changed.
 */

/** Asks for the bytes from `from` up to but not including `to`; fewer when the file ends before. */
export type ReadRange = (from: number, to: number, signal?: AbortSignal) => Promise<RangeAnswer>;

export interface RangeAnswer {
  readonly bytes: Uint8Array;
  /** The size of the whole file now. */
  readonly size: number;
  /** Any text that is another one when the file was changed (`Last-Modified`); not every answer says it. */
  readonly version: string | undefined;
}

export interface FileBytesOptions {
  /** How much is asked for at a time. */
  readonly partBytes?: number;
  /** How much is kept; the parts used least recently go first. */
  readonly budgetBytes?: number;
}

const PART_BYTES = 256 * 1024;
const BUDGET_BYTES = 16 * 1024 * 1024;
/** How much of what is known is compared to tell a file that grew from another one. */
const PROBE_BYTES = 1024;

/** The file is not the one that was read before: all its parts were dropped. */
export class FileReplaced extends Error {
  constructor() {
    super("The file has changed");
    this.name = "FileReplaced";
  }
}

interface Part {
  readonly bytes: Uint8Array;
}

export class FileBytes {
  readonly #ask: ReadRange;
  readonly #partBytes: number;
  readonly #budget: number;
  /** By their number, the one used last at the end. */
  readonly #parts = new Map<number, Part>();
  readonly #asked = new Map<
    number,
    { readonly part: Promise<Part>; readonly signal: AbortSignal | undefined }
  >();
  #held = 0;
  /** Goes up when all is dropped, so that late answers about the old file are known. */
  #generation = 0;
  #size: number | undefined;
  #version: string | undefined;
  #grown: (size: number) => void = () => undefined;

  constructor(ask: ReadRange, options: FileBytesOptions = {}) {
    this.#ask = ask;
    this.#partBytes = options.partBytes ?? PART_BYTES;
    this.#budget = options.budgetBytes ?? BUDGET_BYTES;
  }

  /** The size of the file as the last answer told it; 0 before the first one. */
  get size(): number {
    return this.#size ?? 0;
  }

  /** How many bytes are kept. */
  get held(): number {
    return this.#held;
  }

  /** Calls `listener` with the new size when the file grew. */
  onGrown(listener: (size: number) => void): void {
    this.#grown = listener;
  }

  /**
   * The bytes from `from` up to but not including `to`, or up to the end of the file. Rejects with {@link FileReplaced} when the
   * file was changed other than by growing.
   */
  async read(from: number, to: number, signal?: AbortSignal): Promise<Uint8Array> {
    const numbers: number[] = [];
    const known = this.#size ?? Number.POSITIVE_INFINITY;
    for (
      let number = Math.floor(from / this.#partBytes);
      number * this.#partBytes < Math.min(to, known);
      number += 1
    )
      numbers.push(number);
    const parts = await Promise.all(numbers.map((number) => this.#part(number, to, signal)));
    return joined(
      parts.map(({ bytes }, index) => {
        const start = (numbers[index] ?? 0) * this.#partBytes;
        return bytes.subarray(Math.max(0, from - start), Math.max(0, to - start));
      }),
    );
  }

  /** The bytes from `from` up to but not including `to` without the rest of their part, which is not kept either. */
  look(from: number, to: number, signal?: AbortSignal): Promise<Uint8Array> {
    return this.#take(from, to, signal);
  }

  /**
   * Asks what was added at the end of the file and how large it is now. Rejects with {@link FileReplaced} when its end is not what
   * it was.
   */
  async refresh(signal?: AbortSignal): Promise<number> {
    const known = this.size;
    const from = Math.max(0, known - PROBE_BYTES);
    const before = this.#held === 0 ? undefined : this.#heldFrom(from, known);
    const bytes = await this.#take(from, known + this.#partBytes, signal);
    if (before !== undefined && !isPrefix(before.bytes, bytes.subarray(before.from - from))) {
      this.forget();
      throw new FileReplaced();
    }
    if (this.size > known) this.#extend(known, bytes.subarray(known - from));
    return this.size;
  }

  /** The end of what is kept of the bytes before `to`, not before `from`. */
  #heldFrom(from: number, to: number): { readonly from: number; readonly bytes: Uint8Array } | undefined {
    const number = Math.floor((to - 1) / this.#partBytes);
    const start = number * this.#partBytes;
    const part = this.#parts.get(number);
    if (part === undefined || start + part.bytes.length !== to) return undefined;
    const first = Math.max(from, start);
    return { from: first, bytes: part.bytes.subarray(first - start) };
  }

  /** Adds bytes to the part that ends at `at`, so that it need not be read again. */
  #extend(at: number, added: Uint8Array): void {
    const number = Math.floor(at / this.#partBytes);
    const start = number * this.#partBytes;
    const part = this.#parts.get(number);
    if (part === undefined || start + part.bytes.length !== at) return;
    this.#keep(number, joined([part.bytes, added.subarray(0, start + this.#partBytes - at)]));
  }

  async #part(number: number, to: number, signal: AbortSignal | undefined): Promise<Part> {
    const start = number * this.#partBytes;
    const held = this.#parts.get(number);
    // The last part of a file that grew since ends before what is asked for.
    if (
      held !== undefined &&
      (held.bytes.length === this.#partBytes || start + held.bytes.length >= Math.min(to, this.size))
    ) {
      this.#parts.delete(number);
      this.#parts.set(number, held);
      return held;
    }
    const asked = this.#asked.get(number);
    const gaveUp = () => asked?.signal?.aborted === true;
    if (asked !== undefined && !gaveUp()) {
      try {
        return await asked.part;
      } catch (error) {
        // Who asked first gave up; this one still wants it.
        if (!gaveUp()) throw error;
      }
    }
    signal?.throwIfAborted();
    const part = this.#take(start, start + this.#partBytes, signal).then((bytes) =>
      this.#keep(number, bytes),
    );
    this.#asked.set(number, { part, signal });
    try {
      return await part;
    } finally {
      if (this.#asked.get(number)?.part === part) this.#asked.delete(number);
    }
  }

  /** Reads a range and looks whether the file is still the one it was. */
  async #take(from: number, to: number, signal: AbortSignal | undefined): Promise<Uint8Array> {
    const [generation, askedSize, askedVersion] = [this.#generation, this.#size, this.#version];
    const { bytes, size, version } = await this.#ask(from, to, signal);
    if (generation !== this.#generation) throw new FileReplaced();
    const [known, knownVersion] = [this.#size, this.#version];
    const isSameTime = version === undefined || knownVersion === undefined || version === knownVersion;
    if (known === undefined || (size === known && isSameTime)) {
      this.#size = size;
      this.#version = version ?? knownVersion;
      return bytes;
    }
    // Overtaken by an answer that told of a larger file.
    if (size === askedSize && version === askedVersion) return bytes;
    if (known !== askedSize && size < known && size >= (askedSize ?? 0) && this.#fits(from, bytes))
      return bytes;
    const isSame = size >= known && this.#fits(from, bytes) && (await this.#isUnchanged(from, signal));
    if (!isSame) {
      this.forget();
      throw new FileReplaced();
    }
    if (size === known) {
      // Its time changed but nothing that was compared: what else is kept may be old.
      this.#version = version;
      this.#dropParts();
    } else if (size > this.size) {
      this.#size = size;
      this.#version = version;
      this.#grown(size);
    }
    return bytes;
  }

  /** Whether these bytes are the ones that are kept of the same place. */
  #fits(from: number, bytes: Uint8Array): boolean {
    const to = from + bytes.length;
    for (const [number, part] of this.#parts) {
      const start = number * this.#partBytes;
      const [low, high] = [Math.max(from, start), Math.min(to, start + part.bytes.length)];
      for (let at = low; at < high; at += 1) if (bytes[at - from] !== part.bytes[at - start]) return false;
    }
    return true;
  }

  /** Reads a little of the part used last again, unless it is where `from` is, which was compared already. */
  async #isUnchanged(from: number, signal: AbortSignal | undefined): Promise<boolean> {
    const last = [...this.#parts].at(-1);
    if (last === undefined) return true;
    const [number, { bytes }] = last;
    if (number === Math.floor(from / this.#partBytes)) return true;
    const end = number * this.#partBytes + bytes.length;
    const start = Math.max(0, end - PROBE_BYTES);
    const again = await this.#ask(start, end, signal);
    return this.#fits(start, again.bytes) && again.bytes.length === end - start;
  }

  #keep(number: number, bytes: Uint8Array): Part {
    const part = { bytes };
    this.#held += bytes.length - (this.#parts.get(number)?.bytes.length ?? 0);
    this.#parts.delete(number);
    this.#parts.set(number, part);
    for (const [oldest, { bytes: old }] of this.#parts) {
      if (this.#held <= this.#budget || oldest === number) break;
      this.#parts.delete(oldest);
      this.#held -= old.length;
    }
    return part;
  }

  #dropParts(): void {
    this.#parts.clear();
    this.#asked.clear();
    this.#held = 0;
  }

  /** Drops all that is known of the file. */
  forget(): void {
    this.#generation += 1;
    this.#dropParts();
    this.#size = undefined;
    this.#version = undefined;
  }
}

function isPrefix(start: Uint8Array, bytes: Uint8Array): boolean {
  return start.length <= bytes.length && start.every((byte, at) => byte === bytes[at]);
}

function joined(pieces: readonly Uint8Array[]): Uint8Array {
  const [only] = pieces;
  if (pieces.length <= 1) return only ?? new Uint8Array();
  const all = new Uint8Array(pieces.reduce((sum, piece) => sum + piece.length, 0));
  let at = 0;
  for (const piece of pieces) {
    all.set(piece, at);
    at += piece.length;
  }
  return all;
}
