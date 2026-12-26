/** The panel "Find": the field, its buttons and keys, and what is said about the search. */

import type { TextSearch } from "./text-search.ts";
import type { ToolPanel } from "./tool-panel.ts";

/** How long after the last letter a small file is searched; a large one waits for Enter. */
const TYPED_MS = 200;

/** How long a search may take until it is said that it goes on, with a way to stop it. */
const LONG_MS = 300;

export interface SearchElements {
  readonly field: HTMLInputElement;
  readonly previous: HTMLElement;
  readonly next: HTMLElement;
  readonly matchCase: HTMLElement;
  readonly stop: HTMLElement;
}

export class SearchBar {
  readonly #search: TextSearch;
  readonly #panel: ToolPanel;
  readonly #elements: SearchElements;
  readonly #isSmall: () => boolean;
  #matchCase = false;
  #typed: ReturnType<typeof setTimeout> | undefined;
  #long: ReturnType<typeof setTimeout> | undefined;

  constructor(search: TextSearch, panel: ToolPanel, elements: SearchElements, isSmall: () => boolean) {
    this.#search = search;
    this.#panel = panel;
    this.#elements = elements;
    this.#isSmall = isSmall;
    const { field, previous, next, matchCase, stop } = elements;
    panel.onEnter = (_typed, isBack) => this.#find(isBack);
    previous.addEventListener("click", () => this.#find(true));
    next.addEventListener("click", () => this.#find(false));
    stop.addEventListener("click", () => search.stop());
    matchCase.addEventListener("click", () => this.toggleCase());
    field.addEventListener("input", () => {
      this.#take();
      clearTimeout(this.#typed);
      if (isSmall()) this.#typed = setTimeout(() => this.#find(false), TYPED_MS);
      else if (field.value !== "") panel.say("Press Enter to search");
    });
  }

  toggleCase(): void {
    this.#matchCase = !this.#matchCase;
    this.#elements.matchCase.setAttribute("aria-pressed", String(this.#matchCase));
    const isSearched = this.#search.query.query !== "" || this.#isSmall();
    this.#take();
    if (isSearched) this.#find(false);
  }

  /** To be called when the search has something else to say. */
  show(): void {
    const { stop } = this.#elements;
    const { isBusy, outcome } = this.#search;
    this.#panel.say(isBusy && outcome === "" && !stop.hidden ? "Searching…" : outcome);
    if (!isBusy) {
      clearTimeout(this.#long);
      this.#long = undefined;
      stop.hidden = true;
      return;
    }
    this.#long ??= setTimeout(() => {
      stop.hidden = false;
      this.show();
    }, LONG_MS);
  }

  /** To be called when the panel is closed. */
  end(): void {
    clearTimeout(this.#typed);
  }

  /** What is typed is another query than the last one: what was found of that is forgotten. */
  #take(): void {
    const query = { query: this.#elements.field.value, matchCase: this.#matchCase };
    const { query: last } = this.#search;
    if (query.query !== last.query || query.matchCase !== last.matchCase) this.#search.reset(query);
  }

  #find(back: boolean): void {
    clearTimeout(this.#typed);
    this.#take();
    void this.#search.find(back);
  }
}
