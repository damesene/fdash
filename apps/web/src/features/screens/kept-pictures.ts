import type { PictureSource } from "@fdash-app/ui-kit";

/** More than are in view in several tabs; the ones asked for longest ago go first. */
const MOST = 400;
const AT_ONCE = 6;

/** The pictures a plugin stored for the user (`ctx.kv`), by their keys. Each is asked for when it is drawn first. */
export class KeptPictures {
  readonly #load: (key: string) => Promise<string | null | undefined>;
  readonly #listeners = new Set<() => void>();
  readonly #known = new Map<string, PictureSource>();
  readonly #waiting: string[] = [];
  #loading = 0;
  #version = 0;

  /** `load` answers a URL, `null` when there is no such picture, `undefined` when the core was not reached. */
  constructor(load: (key: string) => Promise<string | null | undefined>) {
    this.#load = load;
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  /** Changes whenever a picture came. */
  readonly version = (): number => this.#version;

  /** What is known of a picture; it is looked for from now on when nothing is. */
  get(key: string): PictureSource {
    if (!this.#known.has(key)) {
      this.#known.set(key, undefined);
      // The newest first: what was scrolled past can wait.
      this.#waiting.push(key);
      void Promise.resolve().then(() => this.#next());
    }
    return this.#known.get(key);
  }

  #next(): void {
    while (this.#loading < AT_ONCE) {
      const key = this.#waiting.pop();
      if (key === undefined) return;
      void this.#one(key);
    }
  }

  async #one(key: string): Promise<void> {
    this.#loading += 1;
    const url = await this.#load(key);
    this.#loading -= 1;
    if (url === undefined) this.#known.delete(key);
    else this.#known.set(key, url === null ? null : { url });
    const [oldest] = this.#known.keys();
    if (this.#known.size > MOST && oldest !== undefined) this.#known.delete(oldest);
    this.#version += 1;
    for (const listener of this.#listeners) listener();
    this.#next();
  }
}
