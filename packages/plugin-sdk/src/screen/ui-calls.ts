import type { ScreenCall, ScreenMessage } from "@fdash-app/contracts";

type WithoutId<T> = T extends unknown ? Omit<T, "id"> : never;
type Answer = Extract<ScreenMessage, { type: "answer" }>;

/** What the screen asks of the user interface: it goes out with the next update and is answered by a message. */
export class UiCalls {
  readonly #answers = new Map<number, (answer: Answer) => void>();
  readonly #onCall: () => void;
  #next = 0;
  #open: ScreenCall[] = [];

  /** `onCall`: something waits to be sent. */
  constructor(onCall: () => void) {
    this.#onCall = onCall;
  }

  call(call: WithoutId<ScreenCall>): Promise<unknown> {
    this.#next += 1;
    const id = this.#next;
    const answered = new Promise<unknown>((resolve, reject) => {
      this.#answers.set(id, ({ result, error }) => {
        if (error === undefined) resolve(result);
        else reject(Object.assign(new Error(error.message), { code: error.code }));
      });
    });
    this.#open.push({ ...call, id });
    this.#onCall();
    return answered;
  }

  answered(answer: Answer): void {
    this.#answers.get(answer.call)?.(answer);
    this.#answers.delete(answer.call);
  }

  /** The calls nobody has sent yet. */
  take(): ScreenCall[] {
    const open = this.#open;
    this.#open = [];
    return open;
  }
}
