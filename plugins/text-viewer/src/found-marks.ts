/** Marks the matches of a search in the text that is seen, with the browser's custom highlights: the text itself stays as it is. */

import { type PageText, TEXT_MATCHES_MAX, type TextMatch } from "@fdash-app/plugin-sdk/web";
import type { TextFile } from "./text-file.ts";
import type { TextSearch } from "./text-search.ts";
import type { DomTextView } from "./text-view.ts";

/** How far around the view matches are asked for, in views, so that not every step of scrolling asks. */
const ASKED_VIEWS = 4;
/** More marks than this are not drawn: only lines of many KiB have so many near the view. */
const MOST_MARKS = 2 * TEXT_MATCHES_MAX;

/** The matches that begin in a part of the file. */
interface Known {
  readonly from: number;
  readonly to: number;
  readonly matches: readonly TextMatch[];
}

export class FoundMarks {
  readonly #file: TextFile;
  readonly #view: DomTextView;
  readonly #search: TextSearch;
  readonly #text: Pick<PageText, "matches">;
  #known: Known | undefined;
  #query: TextSearch["query"] | undefined;
  /** Of the file `#known` is of. */
  #size = 0;
  #asked: AbortController | undefined;

  constructor(file: TextFile, view: DomTextView, search: TextSearch, text: Pick<PageText, "matches">) {
    this.#file = file;
    this.#view = view;
    this.#search = search;
    this.#text = text;
  }

  /** To be called when other text is seen or another match is the current one. */
  draw(): void {
    const { current, query } = this.#search;
    if (query !== this.#query || this.#file.end !== this.#size) {
      this.#asked?.abort();
      this.#asked = undefined;
      this.#known = undefined;
      this.#query = query;
      this.#size = this.#file.end;
    }
    mark("current", current === undefined ? [] : [current], this.#view);
    if (current === undefined) {
      mark("found", [], this.#view);
      return;
    }
    // A view on both sides, as scrolling is seen before this is called again. A match may begin before the first of these bytes.
    const from = Math.max(0, this.#view.byteAt(-this.#view.height) - current.bytes);
    const to = this.#view.byteAt(2 * this.#view.height);
    const known = this.#known;
    const isNear = known !== undefined && known.from <= from && from <= known.to;
    if (!isNear) void this.#ask(this.#around(from).from);
    else if (known.to < to && known.matches.length < MOST_MARKS) void this.#ask(known.to, known);
    const found = known?.matches.filter(({ byte }) => byte >= from && byte < to && byte !== current.byte);
    mark("found", found ?? [], this.#view);
  }

  #around(from: number): { readonly from: number; readonly to: number } {
    const { height } = this.#view;
    return {
      from: Math.min(from, this.#view.byteAt(-ASKED_VIEWS * height)),
      to: this.#view.byteAt((1 + ASKED_VIEWS) * height),
    };
  }

  /** Asks for the matches from `from` on, which go on those of `before`. */
  async #ask(from: number, before?: Known): Promise<void> {
    if (this.#asked !== undefined) return;
    const asked = new AbortController();
    this.#asked = asked;
    const { from: least, to } = this.#around(from);
    let matches: readonly TextMatch[] = [];
    try {
      const { query, matchCase } = this.#search.query;
      const answer = await this.#text.matches(
        { query, matchCase, from, to, limit: TEXT_MATCHES_MAX },
        { encoding: this.#file.encoding, signal: asked.signal },
      );
      matches = answer.matches;
    } catch {
      // The marks are missing there; the search itself says what is wrong.
    }
    if (asked.signal.aborted) return;
    this.#asked = undefined;
    const last = matches.length < TEXT_MATCHES_MAX ? undefined : matches.at(-1);
    // Those far above the view are let go.
    const kept = before?.matches.filter(({ byte }) => byte >= least) ?? [];
    this.#known = {
      from: before === undefined ? from : Math.max(before.from, least),
      to: last === undefined ? to : last.byte + last.bytes,
      matches: [...kept, ...matches],
    };
    this.draw();
  }
}

function mark(name: "current" | "found", matches: readonly TextMatch[], view: DomTextView): void {
  // Not every browser has them; there the current match is selected when the search is closed.
  if (!("highlights" in CSS)) return;
  const ranges = matches
    .map(({ byte, bytes }) => view.rangeOf(byte, byte + bytes))
    .filter((range) => range !== undefined);
  if (ranges.length === 0) CSS.highlights.delete(name);
  else CSS.highlights.set(name, new Highlight(...ranges));
}
