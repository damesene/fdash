import type { ScreenMessage } from "@fdash-app/contracts";
import type { ClientResult } from "../ports/core-client.ts";

const RETRY_MS = 2_000;
/** Something is said so often, so that the core knows that somebody still looks. */
const ALIVE_MS = 45_000;
const MOST_AT_ONCE = 500;

/** Runs something later; the answer cancels it. */
export type Schedule = (ms: number, run: () => void) => () => void;

/** A message without its number. */
export type Unnumbered = ScreenMessage extends infer M
  ? M extends ScreenMessage
    ? Omit<M, "n">
    : never
  : never;

/**
 * Numbers the messages of a session and sends them in order, one request at a time. The core passes over numbers it knows,
 * so a request that failed on the way is sent again.
 */
export class Outbox {
  readonly #send: (messages: readonly ScreenMessage[]) => Promise<ClientResult<unknown>>;
  readonly #schedule: Schedule;
  readonly #onLost: () => void;
  #waiting: ScreenMessage[] = [];
  #n = 0;
  #isSending = false;
  #isOpen = false;
  #isClosed = false;
  #cancelTimer: () => void = () => undefined;

  /** `onLost`: the core does not know the session any more. */
  constructor(
    send: (messages: readonly ScreenMessage[]) => Promise<ClientResult<unknown>>,
    schedule: Schedule,
    onLost: () => void,
  ) {
    this.#send = send;
    this.#schedule = schedule;
    this.#onLost = onLost;
  }

  /** The session is open: messages may go. */
  open(): void {
    this.#isOpen = true;
    this.#later(ALIVE_MS);
    void this.#go();
  }

  close(): void {
    this.#isClosed = true;
    this.#cancelTimer();
  }

  /** Answers the number of the message. */
  add(message: Unnumbered): number {
    this.#n += 1;
    this.#waiting.push({ ...message, n: this.#n });
    // What is said in one go leaves in one request.
    void Promise.resolve().then(() => this.#go());
    return this.#n;
  }

  async #go(): Promise<void> {
    if (!this.#isOpen || this.#isClosed || this.#isSending || this.#waiting.length === 0) return;
    await this.#request();
  }

  async #request(): Promise<void> {
    this.#isSending = true;
    const messages = this.#waiting.slice(0, MOST_AT_ONCE);
    const sent = await this.#send(messages);
    this.#isSending = false;
    if (this.#isClosed) return;
    if (sent.ok) {
      this.#waiting = this.#waiting.slice(messages.length);
      this.#later(ALIVE_MS);
      await this.#go();
    } else if (sent.error.kind === "api") this.#onLost();
    else this.#later(RETRY_MS);
  }

  #later(ms: number): void {
    this.#cancelTimer();
    this.#cancelTimer = this.#schedule(ms, () => {
      if (!this.#isSending && !this.#isClosed) void this.#request();
    });
  }
}
