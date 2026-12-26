/**
 * Searching a file: fdash finds the matches, whatever the size of the file, the page only asks and shows. Which match is the
 * current one, which number it has, and what is said about it.
 */

import {
  FrameCallError,
  type PageText,
  TEXT_MATCHES_MAX,
  type TextEncoding,
  type TextMatch,
  type TextMatchCounts,
} from "@fdash-app/plugin-sdk/web";
import { progressText } from "./scan-text.ts";

export interface Query {
  readonly query: string;
  readonly matchCase: boolean;
}

/** The text as far as the search needs it. */
export interface SearchedText {
  readonly text: Pick<PageText, "matches" | "countMatches">;
  readonly encoding: () => TextEncoding;
  /** The size of the file as far as it is known. */
  readonly end: () => number;
  /** Where the first search of a query starts: where the reader is, or at the match of the query before (`last`). */
  readonly place: (last: TextMatch | undefined) => number;
  /** Brings a match into view. */
  readonly show: (match: TextMatch) => Promise<unknown>;
}

const NONE: Query = { query: "", matchCase: false };
const numberFormat = new Intl.NumberFormat();

export class TextSearch {
  readonly #searched: SearchedText;
  #query = NONE;
  #current: TextMatch | undefined;
  /** The number of the current match among all, from 1. */
  #number: number | undefined;
  #counts: TextMatchCounts | undefined;
  /** The size of the file that was counted. */
  #countedEnd = 0;
  /** The reader stopped the counting; not counted again for this query. */
  #isUncounted = false;
  #last: TextMatch | undefined;
  #finding: AbortController | undefined;
  #counting: AbortController | undefined;
  #outcome = "";
  /** Called when the current match or what is said changed. */
  onChanged: () => void = () => undefined;

  constructor(searched: SearchedText) {
    this.#searched = searched;
  }

  get query(): Query {
    return this.#query;
  }

  get current(): TextMatch | undefined {
    return this.#current;
  }

  get outcome(): string {
    return this.#outcome;
  }

  get isBusy(): boolean {
    return this.#finding !== undefined || this.#counting !== undefined;
  }

  /** Nothing is searched any more: the search is closed, or the file is another one. */
  clear(): void {
    this.reset(NONE);
    this.#last = undefined;
  }

  /** Another query: what was found of the last one is forgotten. */
  reset(query: Query): void {
    this.#end();
    this.#query = query;
    this.#last = this.#current ?? this.#last;
    this.#current = undefined;
    this.#number = undefined;
    this.#counts = undefined;
    this.#isUncounted = false;
    this.#say("");
  }

  /** Ends what is going on; what was found stays. */
  stop(): void {
    if (!this.isBusy) return;
    const wasFinding = this.#finding !== undefined;
    this.#end();
    this.#isUncounted = !wasFinding;
    this.#say(wasFinding ? "Stopped" : "Found, not counted");
  }

  /** Goes to the next match, or the previous one; around the ends of the file. */
  async find(back = false): Promise<void> {
    if (this.#query.query === "") return;
    this.#finding?.abort();
    const finding = new AbortController();
    this.#finding = finding;
    this.#forgetOldCounts();
    this.onChanged();
    try {
      const match = await onceMore(() => this.#nextMatch(back, finding.signal));
      if (finding.signal.aborted) return;
      this.#finding = undefined;
      if (match === undefined) {
        this.#current = undefined;
        this.#say("Not found");
        return;
      }
      this.#step(match, back);
      this.#sayNumber();
      await this.#searched.show(match);
      await this.#count();
    } catch (error) {
      if (finding.signal.aborted) return;
      this.#finding = undefined;
      this.#fail(error);
    }
  }

  async #nextMatch(back: boolean, signal: AbortSignal): Promise<TextMatch | undefined> {
    const current = this.#current;
    const at =
      current === undefined
        ? this.#searched.place(this.#last)
        : current.byte + (back ? 0 : Math.max(1, current.bytes));
    const [over, under] = [{ to: at }, { from: at }];
    for (const range of back ? [over, under] : [under, over]) {
      const { matches } = await this.#searched.text.matches(
        { ...this.#query, ...range, limit: 1, back },
        {
          encoding: this.#searched.encoding(),
          signal,
          onProgress: (progress) => this.#say(progressText("Searching", progress)),
        },
      );
      if (matches[0] !== undefined) return matches[0];
    }
    return undefined;
  }

  /** A file that grew may have more matches than were counted. */
  #forgetOldCounts(): void {
    if (this.#counts === undefined || this.#searched.end() === this.#countedEnd) return;
    this.#counts = undefined;
    this.#number = undefined;
  }

  #step(match: TextMatch, back: boolean): void {
    const all = this.#counts?.matches ?? 0;
    this.#current = match;
    if (this.#number === undefined || all === 0) return;
    this.#number = back ? ((this.#number - 2 + all) % all) + 1 : (this.#number % all) + 1;
  }

  /** Counts the matches of the whole file once, and which of them is the current one. */
  async #count(): Promise<void> {
    if (this.#counting !== undefined || this.#number !== undefined || this.#isUncounted) return;
    const counting = new AbortController();
    this.#counting = counting;
    const { signal } = counting;
    const encoding = this.#searched.encoding();
    this.onChanged();
    try {
      this.#countedEnd = this.#searched.end();
      this.#counts ??= await onceMore(() =>
        this.#searched.text.countMatches(this.#query, {
          encoding,
          signal,
          onProgress: (progress) => {
            if (this.#finding === undefined && !signal.aborted) this.#say(progressText("Counting", progress));
          },
        }),
      );
      // The reader may go on meanwhile.
      for (let numbered: TextMatch | undefined; numbered !== this.#current && !signal.aborted; ) {
        numbered = this.#current;
        this.#number = numbered === undefined ? undefined : await this.#numberOf(numbered, encoding, signal);
      }
    } catch (error) {
      if (signal.aborted) return;
      this.#counting = undefined;
      this.#fail(error);
      return;
    }
    if (signal.aborted) return;
    this.#counting = undefined;
    if (this.#finding === undefined) this.#sayNumber();
  }

  async #numberOf(
    match: TextMatch,
    encoding: TextEncoding,
    signal: AbortSignal,
  ): Promise<number | undefined> {
    let before = 0;
    for (const part of this.#counts?.parts ?? []) {
      if (match.byte >= part.byte + part.bytes) {
        before += part.matches;
        continue;
      }
      const { matches } = await this.#searched.text.matches(
        { ...this.#query, from: part.byte, to: match.byte + 1, limit: TEXT_MATCHES_MAX },
        { encoding, signal },
      );
      // Too many before it to be asked for: only the count is said.
      return matches.at(-1)?.byte === match.byte ? before + matches.length : undefined;
    }
    return undefined;
  }

  #sayNumber(): void {
    const all = this.#counts?.matches;
    if (all === undefined) this.#say(this.#isUncounted ? "Found, not counted" : "Found");
    else if (this.#number === undefined) this.#say(`${numberFormat.format(all)} found`);
    else this.#say(`${numberFormat.format(this.#number)} of ${numberFormat.format(all)}`);
  }

  #fail(error: unknown): void {
    this.#say(`Could not search: ${error instanceof Error ? error.message : String(error)}`);
  }

  #end(): void {
    this.#finding?.abort();
    this.#counting?.abort();
    this.#finding = undefined;
    this.#counting = undefined;
  }

  #say(outcome: string): void {
    this.#outcome = outcome;
    this.onChanged();
  }
}

/** Asks again when the file was changed while fdash read it, which a file that is written to often is. */
async function onceMore<T>(ask: () => Promise<T>): Promise<T> {
  try {
    return await ask();
  } catch (error) {
    if (!(error instanceof FrameCallError) || error.details?.reason !== "sourceChanged") throw error;
    return ask();
  }
}
