import type { ScreenCall, ScreenMessage } from "@fdash-app/contracts";
import { tooMuch } from "./update-size.ts";

type WithoutId<T> = T extends unknown ? Omit<T, "id"> : never;
type Answer = Extract<ScreenMessage, { type: "answer" }>;

/** As many as an update may have. */
const MOST_AT_ONCE = 100;

/** What the screen asks of the user interface: it goes out with the next update and is answered by a message. */
export class UiCalls {
  readonly #answers = new Map<number, (answer: Answer) => void>();
  /** Those without an answer. */
  readonly #waiting = new Map<number, ScreenCall>();
  readonly #onCall: () => void;
  #next = 0;
  #open: ScreenCall[] = [];

  /** `onCall`: something waits to be sent. */
  constructor(onCall: () => void) {
    this.#onCall = onCall;
  }

  call(call: WithoutId<ScreenCall>): Promise<unknown> {
    const problem = tooMuch(call.name === "startTask" ? "The input of the task" : "What was asked for", call);
    if (problem !== undefined) return Promise.reject(problem);
    this.#next += 1;
    const id = this.#next;
    const answered = new Promise<unknown>((resolve, reject) => {
      this.#answers.set(id, ({ result, error }) => {
        if (error === undefined) resolve(result);
        else reject(Object.assign(new Error(error.message), { code: error.code }));
      });
    });
    const asked = { ...call, id };
    this.#waiting.set(id, asked);
    this.#open.push(asked);
    this.#onCall();
    return answered;
  }

  answered(answer: Answer): void {
    this.#answers.get(answer.call)?.(answer);
    this.#answers.delete(answer.call);
    this.#waiting.delete(answer.call);
  }

  /**
   * The calls to send now: those nobody has sent yet, or with `isAgain` all that wait for an answer, as they may have been lost
   * on the way. The user interface passes over one it knows.
   */
  take(isAgain: boolean): ScreenCall[] {
    if (isAgain) this.#open = [...this.#waiting.values()];
    const now = this.#open.splice(0, MOST_AT_ONCE);
    if (this.#open.length > 0) this.#onCall();
    return now;
  }
}
