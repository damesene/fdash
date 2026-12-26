import type { Block } from "./arrangement.ts";

/**
 * Names the blocks of one place from drawing to drawing, for frameworks that know their parts by names. A bar or a grid stays the
 * same one as long as something of it stays, so a field that appears before another one does not take its focus away.
 */
export class BlockKeys {
  #known: ReadonlyMap<string, string> = new Map();
  #last = 0;

  /** One key for each block. */
  keysOf(blocks: readonly Block[]): readonly string[] {
    const now = new Map<string, string>();
    const taken = new Set<string>();
    const keys = blocks.map((block) => {
      if (block.kind === "one") return block.id;
      const before = block.ids.flatMap((id) => this.#known.get(`${block.kind} ${id}`) ?? []);
      const key = before.find((one) => !taken.has(one)) ?? this.#next(block.kind);
      taken.add(key);
      for (const id of block.ids) now.set(`${block.kind} ${id}`, key);
      return key;
    });
    this.#known = now;
    return keys;
  }

  #next(kind: string): string {
    this.#last += 1;
    // A space is in no id that an SDK makes from a place.
    return `${kind} ${this.#last}`;
  }
}
