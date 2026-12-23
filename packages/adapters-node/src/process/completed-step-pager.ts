import type { CompletedStepSource } from "@fdash-app/application";
import { COMPLETED_STEPS_PAGE_SIZE } from "@fdash-app/contracts";
import { type DomainError, ok, type Result, type StepRef } from "@fdash-app/domain";

/**
 * Pages of the step refs a job completed in earlier attempts (F-07): the first page goes with the
 * `start` message, the worker asks for the others one by one. Each page is read from the store
 * only when it is needed (keyset after the last ref sent), so the server never holds all refs.
 */
export class CompletedStepPager {
  readonly #source: CompletedStepSource;
  #after: StepRef | undefined;
  #more = false;
  #reading = false;

  constructor(source: CompletedStepSource) {
    this.#source = source;
  }

  /** Whether a page was offered (`more`) and not yet asked for. */
  get more(): boolean {
    return this.#more && !this.#reading;
  }

  /** The next page of completed step refs; `more` when another page follows. */
  async nextPage(): Promise<Result<{ refs: string[]; more: boolean }, DomainError>> {
    this.#reading = true;
    const page = await this.#source.page({
      limit: COMPLETED_STEPS_PAGE_SIZE,
      ...(this.#after === undefined ? {} : { after: this.#after }),
    });
    this.#reading = false;
    if (!page.ok) {
      this.#more = false;
      return page;
    }
    const refs = page.value.refs.slice(0, COMPLETED_STEPS_PAGE_SIZE);
    this.#after = refs.at(-1) ?? this.#after;
    // A source that claims more but sends nothing would make the worker ask forever.
    this.#more = page.value.more && refs.length > 0;
    return ok({ refs: [...refs], more: this.#more });
  }
}
