import { isPromise } from "./handler-runs.ts";
import type { Handled } from "./part.ts";

/** What the user closed, which counts as closing until the author is done with it. */
export class Closing {
  readonly #atWork = new Set<string>();

  has(id: string): boolean {
    return this.#atWork.has(id);
  }

  until(id: string, handled: Handled): Handled {
    if (!isPromise(handled)) return handled;
    this.#atWork.add(id);
    return Promise.resolve(handled).finally(() => this.#atWork.delete(id));
  }
}
