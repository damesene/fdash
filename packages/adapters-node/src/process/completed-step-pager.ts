import { COMPLETED_STEPS_PAGE_SIZE } from "@fdash-app/contracts";
import type { StepRef } from "@fdash-app/domain";

/**
 * Pages of the step refs a job completed in earlier attempts (F-07): the first page goes with the
 * `start` message, the worker asks for the others one by one.
 */
export class CompletedStepPager {
  readonly #refs: Iterator<StepRef>;
  #next: IteratorResult<StepRef> | undefined;
  #more = false;

  constructor(completed: ReadonlySet<StepRef>) {
    this.#refs = completed.values();
  }

  /** Whether a page was offered (`more`) and not yet asked for. */
  get more(): boolean {
    return this.#more;
  }

  /** The next page of completed step refs; `more` when another page follows. */
  nextPage(): { refs: string[]; more: boolean } {
    const refs: string[] = [];
    let next = this.#next ?? this.#refs.next();
    while (!next.done && refs.length < COMPLETED_STEPS_PAGE_SIZE) {
      refs.push(next.value);
      next = this.#refs.next();
    }
    this.#next = next;
    this.#more = next.done !== true;
    return { refs, more: this.#more };
  }
}
