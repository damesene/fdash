import type { ScreenMessage } from "@fdash-app/contracts";
import type { Description } from "./description.ts";
import { relabelled, renamedRecord } from "./message-places.ts";

/** What the log tells the author of a screen that works, but loses what users do. Each once, as it comes again and again. */
export class AuthorAdvice {
  readonly #warn: (advice: string) => void;
  readonly #told = new Set<string>();

  constructor(warn: (advice: string) => void) {
    this.#warn = warn;
  }

  /** The label of an element changes, so it wants a name. */
  relabelled(id: string, told: Description | undefined, drawing: Description): void {
    if (this.#told.has(id) || !drawing.isRelabelled(id, told)) return;
    this.#told.add(id);
    this.#warn(relabelled(told, drawing, id));
  }

  /** Typing changed the `key` of the details, so the field the user is in went away. */
  typed(
    messages: readonly ScreenMessage[],
    before: Description | undefined,
    now: Description | undefined,
  ): void {
    const [first] = messages;
    if (first?.type !== "change" || this.#told.has("key")) return;
    if (!messages.every((one) => one.type === "change" && one.id === first.id)) return;
    const problem = renamedRecord(before, now, first.id);
    if (problem === undefined) return;
    this.#told.add("key");
    this.#warn(problem);
  }
}
