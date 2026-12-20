import type { IdGenerator } from "../ports/id-generator.ts";

/** Deterministic ids `<prefix>-000001`, `<prefix>-000002`, ... (sortable like UUIDv7). */
export class SequentialIdGenerator implements IdGenerator {
  readonly #prefix: string;
  #counter = 0;

  constructor(prefix = "id") {
    this.#prefix = prefix;
  }

  next(): string {
    this.#counter += 1;
    return `${this.#prefix}-${String(this.#counter).padStart(6, "0")}`;
  }
}
