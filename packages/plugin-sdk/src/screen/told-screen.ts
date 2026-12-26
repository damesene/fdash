import type { ScreenCall, ScreenUpdate } from "@fdash-app/contracts";
import { changesOf } from "./changes.ts";
import { Description } from "./description.ts";
import type { ElementAges } from "./element-ages.ts";
import { notDrawn } from "./message-places.ts";
import type { UiCalls } from "./ui-calls.ts";
import { parcels, type TooMuchError, tooMuch } from "./update-size.ts";

type Changes = Omit<ScreenUpdate, "version" | "answers" | "calls">;

interface Around {
  readonly update: (update: ScreenUpdate) => void;
  readonly calls: UiCalls;
  readonly ages: ElementAges;
  /** A drawing is too much for an update; said once until one fits again. */
  readonly onTooMuch: (problem: TooMuchError) => void;
}

/** What the user interface was told of the screen, and what it is told next. */
export class ToldScreen {
  readonly #around: Around;
  #drawing: Description | undefined;
  #version = 0;
  #answered = 0;
  #isTooMuch = false;

  constructor(around: Around) {
    this.#around = around;
  }

  /** The drawing that the user interface has. */
  get drawing(): Description | undefined {
    return this.#drawing;
  }

  get version(): number {
    return this.#version;
  }

  /**
   * Tells what is new in a drawing, or all of it with `isWhole`. When that is too much, the one before stays, with the reason above it.
   * Answers the drawing told, or why there is none.
   */
  draw(next: Description, answers: number, isWhole: boolean): Description | TooMuchError {
    const known = isWhole ? undefined : this.#drawing;
    let drawing = next;
    let changes = changesOf(known, next);
    const problem = tooMuch("What changed", changes);
    if (problem !== undefined) {
      if (!this.#isTooMuch) this.#around.onTooMuch(problem);
      if (this.#drawing === undefined) return problem;
      drawing = Description.below(notDrawn(problem), this.#drawing);
      changes = changesOf(known, drawing);
      if (tooMuch("", changes) !== undefined) return problem;
    }
    this.#isTooMuch = problem !== undefined;
    this.#drawing = drawing;
    this.tell(answers, { ...(known === undefined ? { whole: true } : {}), ...changes });
    return drawing;
  }

  /** Sends the calls that wait, and that everything up to `answers` was heard. */
  tell(answers: number, changes: Changes = {}): void {
    const calls = this.#around.calls.take(changes.whole === true);
    const isNews = Object.keys(changes).length > 0 || calls.length > 0 || this.#answered < answers;
    if (!isNews) return;
    this.#answered = answers;
    for (const [at, some] of parcels(changes, calls).entries())
      this.#send(answers, at === 0 ? changes : {}, some);
  }

  #send(answers: number, changes: Changes, calls: ScreenCall[]): void {
    this.#version += 1;
    if (this.#drawing !== undefined) this.#around.ages.told(this.#drawing, this.#version);
    this.#around.update({
      version: this.#version,
      answers,
      ...changes,
      ...(calls.length === 0 ? {} : { calls }),
    });
  }
}
