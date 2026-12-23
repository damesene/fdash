/**
 * Rendition bytes the viewer holds (ADR-0034, viewer use): the shown image's and its neighbours',
 * fetched ahead so stepping shows the next picture at once. Bounded: it keeps only the keys last
 * wanted (the shown image and the next and previous one) and cancels a fetch it no longer wants,
 * so stepping quickly through a folder never piles up downloads. Each held image is an object URL
 * of the fetched bytes, released when it is dropped.
 */

/** What the store needs of the page (a browser window has these; tests pass fakes). */
export interface StoreDeps {
  /** Reads a rendition URL as bytes; rejects on a failed or cancelled read. */
  readonly fetch: (url: string, signal: AbortSignal) => Promise<Blob>;
  readonly createObjectUrl: (blob: Blob) => string;
  readonly revokeObjectUrl: (url: string) => void;
}

/** The most renditions held or on their way: the shown image and one on each side. */
export const MAX_HELD = 3;

interface Held {
  readonly url: string;
  readonly abort: AbortController;
  /** The object URL once fetched; `undefined` when the read failed or was cancelled. */
  readonly image: Promise<string | undefined>;
  objectUrl?: string;
}

export class RenditionStore {
  readonly #deps: StoreDeps;
  readonly #held = new Map<string, Held>();

  constructor(deps: StoreDeps) {
    this.#deps = deps;
  }

  /** Keys held or on their way, oldest first. */
  get keys(): readonly string[] {
    return [...this.#held.keys()];
  }

  /**
   * The rendition at `url` for the image `key` as an object URL, fetched now unless held or on its
   * way already (for the same URL); `undefined` when it could not be read or was dropped meanwhile.
   */
  load(key: string, url: string): Promise<string | undefined> {
    const held = this.#held.get(key);
    if (held !== undefined && held.url === url) return held.image;
    if (held !== undefined) this.#drop(key, held);
    const abort = new AbortController();
    const entry: Held = {
      url,
      abort,
      image: this.#deps.fetch(url, abort.signal).then(
        (blob) => {
          if (abort.signal.aborted) return undefined;
          const objectUrl = this.#deps.createObjectUrl(blob);
          entry.objectUrl = objectUrl;
          return objectUrl;
        },
        () => undefined,
      ),
    };
    this.#held.set(key, entry);
    this.#trim(key);
    return entry.image;
  }

  /**
   * Keeps only these keys (the shown image and its neighbours), cancelling and releasing the rest;
   * at most {@link MAX_HELD}, the first ones kept.
   */
  keep(keys: readonly string[]): void {
    const kept = new Set(keys.slice(0, MAX_HELD));
    for (const [key, held] of [...this.#held]) if (!kept.has(key)) this.#drop(key, held);
  }

  /** Drops everything (the page goes away). */
  clear(): void {
    this.keep([]);
  }

  /** Beyond the bound, the oldest entries other than `newest` go. */
  #trim(newest: string): void {
    for (const [key, held] of [...this.#held]) {
      if (this.#held.size <= MAX_HELD) return;
      if (key !== newest) this.#drop(key, held);
    }
  }

  #drop(key: string, held: Held): void {
    this.#held.delete(key);
    // A fetched one is released; one on its way is cancelled.
    if (held.objectUrl === undefined) held.abort.abort();
    else this.#deps.revokeObjectUrl(held.objectUrl);
  }
}
