/**
 * Values of which only the newest counts: a text that is typed, the row under the cursor, the rows in view. While one
 * waits for its answer the next is held back, so a slow plugin is never flooded and what is on the way stays little.
 */
export class Latest<Value> {
  readonly #flights = new Map<string, { readonly n: number; held?: { readonly value: Value } }>();

  /** Whether the value should go now; otherwise it is held back. */
  offer(key: string, value: Value): boolean {
    const flight = this.#flights.get(key);
    if (flight === undefined) return true;
    flight.held = { value };
    return false;
  }

  /** The value of `key` went out with the message `n`. */
  sent(key: string, n: number): void {
    this.#flights.set(key, { n });
  }

  /** Whether something newer than the plugin knows with `answers` is on the way or held back. */
  isAhead(key: string, answers: number): boolean {
    const flight = this.#flights.get(key);
    return flight !== undefined && (flight.n > answers || flight.held !== undefined);
  }

  /** Whether anything waits for its answer. */
  get isBusy(): boolean {
    return this.#flights.size > 0;
  }

  isWaiting(key: string): boolean {
    return this.#flights.has(key);
  }

  /** Whether something is held back, which the plugin has not heard of. */
  isHeld(key: string): boolean {
    return this.#flights.get(key)?.held !== undefined;
  }

  /** The plugin knows of all messages up to `answers`: the held values that go now. */
  answered(answers: number): readonly (readonly [string, Value])[] {
    return this.#take(({ n }) => n <= answers);
  }

  /** The held values, to go before something that builds on them. */
  flush(): readonly (readonly [string, Value])[] {
    return this.#take(({ held }) => held !== undefined);
  }

  forget(key: string): void {
    this.#flights.delete(key);
  }

  #take(isDue: (flight: { readonly n: number; readonly held?: { readonly value: Value } }) => boolean) {
    const due = [...this.#flights].filter(([, flight]) => isDue(flight));
    for (const [key] of due) this.#flights.delete(key);
    return due.flatMap(([key, { held }]) => (held === undefined ? [] : [[key, held.value] as const]));
  }
}
