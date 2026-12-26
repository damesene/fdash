import { SCREEN_LIMITS } from "@fdash-app/contracts";
import type { Handled, PressState } from "./part.ts";

/** Where a handler belongs: a button, a field, or something in a row. What it throws stands there. */
export interface Place {
  readonly id: string;
  readonly row?: string | undefined;
  /** The button of the row, or the column. */
  readonly inRow?: string | undefined;
  /** A button is busy while its handler works. */
  readonly isButton: boolean;
}

interface Run {
  readonly place: Place;
  state: PressState;
  /** What identifies the element at the place, as it was drawn first with this state: for another one the state is over. */
  identity?: string;
  /** The value beside a refusal, as it was drawn first: with another one the refusal is over. */
  value?: string;
}

/** What the user did was for something that is not there any more, so there is no place to say it at. */
export class ScreenChangedError extends Error {
  /** A text of the user is lost. */
  readonly isLoss: boolean;

  /** `typed`: the text that was not stored, so that the user has it. */
  constructor(typed?: string) {
    super(
      typed === undefined || typed === ""
        ? "The screen changed meanwhile, so this did not count"
        : `The screen changed meanwhile, so this was not stored: ${typed}`,
    );
    this.isLoss = typed !== undefined && typed !== "";
  }
}

/** So many lost texts are told at once; older ones than that nobody puts right any more. */
const MOST_LOST = 10;

const keyOf = (id: string, row = "", inRow = "") => JSON.stringify([id, row, inRow]);

/** Runs the handlers of the author, and knows which buttons are busy and what failed where. */
export class HandlerRuns {
  readonly #runs = new Map<string, Run>();
  readonly #onEnd: () => void;
  readonly #onError: (error: unknown) => void;
  #failure: string | undefined;
  #lost: readonly string[] = [];

  constructor(onEnd: () => void, onError: (error: unknown) => void) {
    this.#onEnd = onEnd;
    this.#onError = onError;
  }

  /** A button at work is busy whatever it says meanwhile. */
  press(identity: string, id: string, row?: string, action?: string): PressState {
    const run = this.#runs.get(keyOf(id, row, action));
    if (run === undefined || run.state.busy) return run?.state ?? {};
    run.identity ??= identity;
    return run.identity === identity ? run.state : {};
  }

  refusal(identity: string, value: string, id: string, row?: string, column?: string): string | undefined {
    const run = this.#runs.get(keyOf(id, row, column));
    if (run?.state.error === undefined) return undefined;
    run.identity ??= identity;
    run.value ??= value;
    if (run.identity === identity && run.value === value) return run.state.error;
    this.#runs.delete(keyOf(id, row, column));
    return undefined;
  }

  /**
   * Of a handler without a place, or whose place is gone: until the user does something else or puts it away. That a text was
   * lost stays until it is put away: the next step of the user came perhaps before they could see it.
   */
  get failure(): string | undefined {
    const all = this.#failure === undefined ? this.#lost : [...this.#lost, this.#failure];
    return all.length === 0 ? undefined : all.join("\n");
  }

  forgetFailure(): void {
    this.#failure = undefined;
    this.#lost = [];
  }

  /** Forgets what belongs to elements that are gone, or others by now. */
  keepOnly(identityOf: (id: string) => string | undefined): void {
    for (const [key, { place, state, identity }] of this.#runs) {
      const now = identityOf(place.id);
      const isKnown = state.busy ? now?.startsWith("button") : identity === undefined || identity === now;
      const isOther = place.row === undefined && !isKnown;
      if (now === undefined || isOther) this.#runs.delete(key);
    }
  }

  isBusy({ id, row, inRow }: Place): boolean {
    return this.#runs.get(keyOf(id, row, inRow))?.state.busy === true;
  }

  /** Says at a place that what the user did there did not count; above everything when there is no such place. */
  refuse(place: Place | undefined, typed?: string): void {
    this.#failure = undefined;
    const error = new ScreenChangedError(typed);
    if (place === undefined) this.#changed(error);
    else
      this.#runs.set(keyOf(place.id, place.row, place.inRow), { place, state: { error: reasonOf(error) } });
  }

  #changed(error: ScreenChangedError): void {
    const reason = reasonOf(error);
    if (error.isLoss) this.#lost = [...this.#lost, reason].slice(-MOST_LOST);
    else this.#failure = reason;
  }

  /** What the user did. While the handler of a button works a second press of it does nothing. */
  run(handler: () => Handled, place?: Place): void {
    if (place !== undefined && this.isBusy(place)) return;
    this.#failure = undefined;
    this.runAside(handler, place);
  }

  /** What nobody did, such as a timer: an older failure still stands. */
  runAside(handler: () => Handled, place?: Place): void {
    const key = place === undefined ? "" : keyOf(place.id, place.row, place.inRow);
    this.#runs.delete(key);
    const run: Run | undefined = place && { place, state: {} };
    const isThere = () => run !== undefined && this.#runs.get(key) === run;
    const failed = (error: unknown) => {
      this.#onError(error);
      const reason = reasonOf(error);
      if (error instanceof ScreenChangedError) {
        if (isThere()) this.#runs.delete(key);
        this.#changed(error);
      } else if (run === undefined || !this.#runs.has(key)) this.#failure = reason;
      else if (isThere()) run.state = { error: reason };
      // Else the user has done the same again, and only that counts.
    };
    if (run !== undefined) this.#runs.set(key, run);
    const ended = () => {
      if (isThere()) this.#runs.delete(key);
    };
    try {
      const handled = handler();
      if (!isPromise(handled)) {
        ended();
        return;
      }
      if (run?.place.isButton) run.state = { busy: true };
      void Promise.resolve(handled).then(ended, failed).then(this.#onEnd);
    } catch (error) {
      failed(error);
    }
  }
}

export const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

const reasonOf = (error: unknown) => messageOf(error).slice(0, SCREEN_LIMITS.label);

/** Not what a handler returns by the way, such as the `Map` of `(row, typed) => names.set(row, typed)`. */
export const isPromise = (value: unknown): value is PromiseLike<unknown> =>
  typeof value === "object" && value !== null && "then" in value && typeof value.then === "function";
