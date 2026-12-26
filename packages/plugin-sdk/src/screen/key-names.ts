/** Longer ones do not stand in the ids of elements: many selected rows make one of any length. */
const LONGEST = 200;
/** One that was forgotten is another one when it comes back, so what was typed for it before is refused, never misplaced. */
const MOST_KNOWN = 50;

/** Names what the details of a split are about, for the ids of what stands in them: another key is always another name. */
export class KeyNames {
  readonly #known = new Map<string, number>();
  #last = 0;

  /** `keys`: of one record, or of all that are shown together, in any order. */
  nameOf(keys: string | number | readonly (string | number)[]): string {
    const text = JSON.stringify(typeof keys === "object" ? keys.map(String).sort() : String(keys));
    if (text.length <= LONGEST) return text;
    let number = this.#known.get(text);
    if (number === undefined) {
      this.#last += 1;
      number = this.#last;
    }
    this.#known.delete(text);
    this.#known.set(text, number);
    const [oldest] = this.#known.keys();
    if (this.#known.size > MOST_KNOWN && oldest !== undefined) this.#known.delete(oldest);
    return `#${number}`;
  }
}
