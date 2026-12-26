/** Marks the matches of a search in the text that is seen, with the browser's custom highlights: the text itself stays as it is. */

import { type PageText, TEXT_MATCHES_MAX, type TextMatch } from "@fdash-app/plugin-sdk/web";
import type { TextFile } from "./text-file.ts";
import type { TextSearch } from "./text-search.ts";
import type { DomTextView } from "./text-view.ts";

/** Matches are asked for by the MiB that is seen. */
const PART_BYTES = 1024 * 1024;
const KEPT_PARTS = 4;

export class FoundMarks {
  readonly #file: TextFile;
  readonly #view: DomTextView;
  readonly #search: TextSearch;
  readonly #text: Pick<PageText, "matches">;
  readonly #parts = new Map<number, readonly TextMatch[]>();
  #query: TextSearch["query"] | undefined;
  /** Of the file the parts are of. */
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
      this.#parts.clear();
      this.#query = query;
      this.#size = this.#file.end;
    }
    mark("current", current === undefined ? [] : [current], this.#view);
    if (current === undefined) {
      mark("found", [], this.#view);
      return;
    }
    // A screen on both sides, as scrolling is seen before this is called again.
    const from = this.#view.byteAt(-this.#view.height);
    const to = this.#view.byteAt(2 * this.#view.height);
    const found: TextMatch[] = [];
    for (let part = Math.floor(from / PART_BYTES); part * PART_BYTES < to; part += 1) {
      const matches = this.#parts.get(part);
      if (matches === undefined) void this.#ask(part);
      else found.push(...matches.filter(({ byte, bytes }) => byte < to && byte + bytes > from));
    }
    mark(
      "found",
      found.filter(({ byte }) => byte !== current.byte),
      this.#view,
    );
  }

  async #ask(part: number): Promise<void> {
    if (this.#asked !== undefined) return;
    const asked = new AbortController();
    this.#asked = asked;
    let matches: readonly TextMatch[] = [];
    try {
      const { query, matchCase } = this.#search.query;
      const from = part * PART_BYTES;
      const answer = await this.#text.matches(
        { query, matchCase, from, to: from + PART_BYTES, limit: TEXT_MATCHES_MAX },
        { encoding: this.#file.encoding, signal: asked.signal },
      );
      matches = answer.matches;
    } catch {
      // The marks are missing there; the search itself says what is wrong.
    }
    if (asked.signal.aborted) return;
    this.#asked = undefined;
    this.#parts.set(part, matches);
    for (const oldest of this.#parts.keys()) {
      if (this.#parts.size <= KEPT_PARTS) break;
      this.#parts.delete(oldest);
    }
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
