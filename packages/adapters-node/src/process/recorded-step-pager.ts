import type { RecordedStepSource } from "@fdash-app/application";
import { RECORDED_STEPS_PAGE_SIZE, type WorkerRecordedStep } from "@fdash-app/contracts";
import { recordedStepToDto } from "@fdash-app/core-api/wire";
import { type DomainError, ok, type Result, type StepRef } from "@fdash-app/domain";

/**
 * Pages of the steps a job recorded in earlier attempts (F-07): the first page goes with the
 * `start` message, the worker asks for the others one by one. Each page is read from the store
 * only when it is needed (keyset after the last ref sent), so the server never holds all steps.
 */
export class RecordedStepPager {
  readonly #source: RecordedStepSource;
  #after: StepRef | undefined;
  #more = false;
  #reading = false;

  constructor(source: RecordedStepSource) {
    this.#source = source;
  }

  /** Whether a page was offered (`more`) and not yet asked for. */
  get more(): boolean {
    return this.#more && !this.#reading;
  }

  /** The next page of recorded steps; `more` when another page follows. */
  async nextPage(): Promise<Result<{ steps: WorkerRecordedStep[]; more: boolean }, DomainError>> {
    this.#reading = true;
    const page = await this.#source.page({
      limit: RECORDED_STEPS_PAGE_SIZE,
      ...(this.#after === undefined ? {} : { after: this.#after }),
    });
    this.#reading = false;
    if (!page.ok) {
      this.#more = false;
      return page;
    }
    const steps = page.value.steps.slice(0, RECORDED_STEPS_PAGE_SIZE);
    this.#after = steps.at(-1)?.ref ?? this.#after;
    // A source that claims more but sends nothing would make the worker ask forever.
    this.#more = page.value.more && steps.length > 0;
    return ok({ steps: steps.map(recordedStepToDto), more: this.#more });
  }
}
