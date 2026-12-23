import type { WorkerStep, WorkerToSupervisor } from "@fdash-app/contracts";
import { intendedStepToDto, stepToDto } from "@fdash-app/core-api/wire";
import type { IntendedStep, JobStep } from "@fdash-app/domain";

/** Ended steps are sent in batches: when this many are waiting, or every flush interval. */
const STEP_BATCH_SIZE = 64;

/**
 * What the worker tells the supervisor about steps (brief 7.4): ended ones in batches, and the ones
 * about to begin, which wait until the supervisor has stored them.
 */
export class StepReports {
  readonly #send: (message: WorkerToSupervisor) => void;
  #ended: WorkerStep[] = [];
  #batch = 0;
  /** Waiting for `intentsRecorded`, by batch. */
  readonly #waiting = new Map<number, () => void>();
  #cancelled = false;

  constructor(send: (message: WorkerToSupervisor) => void) {
    this.#send = send;
  }

  ended(step: JobStep): void {
    this.#ended.push(stepToDto(step));
    if (this.#ended.length >= STEP_BATCH_SIZE) this.flush();
  }

  flush(): void {
    const [first, ...rest] = this.#ended;
    if (first === undefined) return;
    this.#ended = [];
    this.#send({ type: "stepsDone", steps: [first, ...rest] });
  }

  /**
   * Resolves when the supervisor stored the steps, or once the job is cancelled. Ended steps go
   * first: the new ones may undo what a resumed job would look for (a name used again).
   */
  intended(steps: readonly IntendedStep[]): Promise<void> {
    const [first, ...rest] = steps.map(intendedStepToDto);
    if (first === undefined || this.#cancelled) return Promise.resolve();
    this.flush();
    this.#batch += 1;
    const batch = this.#batch;
    return new Promise((resolve) => {
      this.#waiting.set(batch, resolve);
      this.#send({ type: "stepsIntended", batch, steps: [first, ...rest] });
    });
  }

  recorded(batch: number): void {
    this.#waiting.get(batch)?.();
    this.#waiting.delete(batch);
  }

  /** The job is cancelled: nobody waits any more. */
  cancel(): void {
    this.#cancelled = true;
    for (const batch of [...this.#waiting.keys()]) this.recorded(batch);
  }
}
