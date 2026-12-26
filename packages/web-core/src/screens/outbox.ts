import type { ErrorCode, ScreenMessage } from "@fdash-app/contracts";
import type { ClientResult } from "../ports/core-client.ts";

const RETRY_MS = 2_000;
/** Something is said so often, so that the core knows that somebody still looks. */
const ALIVE_MS = 45_000;
const MOST_AT_ONCE = 500;

/** Sent again it would be answered the same. */
const IS_FINAL: ReadonlySet<ErrorCode> = new Set(["NOT_FOUND", "VALIDATION_ERROR"]);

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
  readonly #send: (messages: readonly ScreenMessage[], isLast?: boolean) => Promise<ClientResult<unknown>>;
  readonly #schedule: Schedule;
  readonly #onLost: () => void;
  readonly #onRefused: (message: ScreenMessage) => void;
  readonly #onSent: () => void;
  #waiting: ScreenMessage[] = [];
  #n: number;
  /** How many messages go at once; fewer while the core refuses some, until it is known which one. */
  #atOnce = MOST_AT_ONCE;
  #isSending = false;
  /** The last request did not arrive. */
  #hasFailed = false;
  #isOpen = false;
  #isClosed = false;
  #cancelTimer: () => void = () => undefined;

  /** `onLost`: the core does not know the session any more. `onRefused`: it does not take this message, whenever it is sent. `onSent`: it has taken some. `said`: the last number of the window that had the session before. */
  constructor(
    send: (messages: readonly ScreenMessage[], isLast?: boolean) => Promise<ClientResult<unknown>>,
    schedule: Schedule,
    onLost: () => void,
    onRefused: (message: ScreenMessage) => void,
    onSent: () => void = () => undefined,
    said = 0,
  ) {
    this.#n = said;
    this.#send = send;
    this.#schedule = schedule;
    this.#onLost = onLost;
    this.#onRefused = onRefused;
    this.#onSent = onSent;
  }

  /** The session is open: messages may go. Said again it changes nothing. */
  open(): void {
    if (this.#isOpen) return;
    this.#isOpen = true;
    this.#later(ALIVE_MS);
    void this.#go();
  }

  /** The number of the last message. */
  get said(): number {
    return this.#n;
  }

  /** Something waits because the core cannot be reached. */
  get isStuck(): boolean {
    return this.#hasFailed && !this.isEmpty;
  }

  /** The core has taken everything. */
  get isEmpty(): boolean {
    return this.#waiting.length === 0;
  }

  /**
   * The page goes away: all that is left goes at once, also what is on its way, as nobody knows whether that arrives. The core
   * passes over the numbers it has.
   */
  sendLast(): void {
    if (this.#isOpen && !this.#isClosed && !this.isEmpty)
      void this.#send(this.#waiting.slice(0, MOST_AT_ONCE), true);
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
    const messages = this.#waiting.slice(0, this.#atOnce);
    const sent = await this.#send(messages);
    this.#isSending = false;
    this.#hasFailed = !sent.ok;
    if (this.#isClosed) return;
    if (sent.ok) {
      this.#waiting = this.#waiting.slice(messages.length);
      this.#atOnce = MOST_AT_ONCE;
      this.#later(ALIVE_MS);
      this.#onSent();
      await this.#go();
    } else if (sent.error.kind !== "api" || !IS_FINAL.has(sent.error.code)) this.#later(RETRY_MS);
    else if (sent.error.code === "NOT_FOUND") this.#onLost();
    else {
      if (messages.length > 1) this.#atOnce = Math.ceil(messages.length / 2);
      else this.#passOver(messages[0]);
      await this.#go();
    }
  }

  /** The number of a refused message has to be used, as the plugin's answers are counted: it asks how everything is now. */
  #passOver(refused: ScreenMessage | undefined): void {
    if (refused === undefined || refused.type === "repeat") {
      this.#onLost();
      return;
    }
    this.#waiting = [{ type: "repeat", n: refused.n }, ...this.#waiting.slice(1)];
    this.#onRefused(refused);
  }

  #later(ms: number): void {
    this.#cancelTimer();
    this.#cancelTimer = this.#schedule(ms, () => {
      if (!this.#isSending && !this.#isClosed) void this.#request();
    });
  }
}
