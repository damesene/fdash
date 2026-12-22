import type { JobAnswer, JobQuestion } from "@fdash-app/application";

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** A question without its id, which {@link PendingQuestions} assigns. */
export type NewQuestion = DistributiveOmit<JobQuestion, "questionId">;

/**
 * The questions a worker's job asks and waits for (a plan's conflicts, a plugin task's choices):
 * each gets an id, is sent, and waits until its answer arrives or the job is cancelled.
 */
export class PendingQuestions {
  readonly #send: (question: JobQuestion) => void;
  readonly #pending = new Map<string, (answer: JobAnswer | undefined) => void>();
  #count = 0;

  constructor(send: (question: JobQuestion) => void) {
    this.#send = send;
  }

  ask(question: NewQuestion): Promise<JobAnswer | undefined> {
    this.#count += 1;
    const questionId = `q${this.#count}`;
    return new Promise((resolve) => {
      this.#pending.set(questionId, resolve);
      this.#send({ ...question, questionId });
    });
  }

  /** An answer to a question no longer asked (it raced a cancel) is ignored. */
  answered(answer: JobAnswer): void {
    const resolve = this.#pending.get(answer.questionId);
    if (resolve === undefined) return;
    this.#pending.delete(answer.questionId);
    resolve(answer);
  }

  /** The job was cancelled: every waiting question ends without an answer. */
  cancelAll(): void {
    for (const resolve of this.#pending.values()) resolve(undefined);
    this.#pending.clear();
  }
}
