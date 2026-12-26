import type { ScreenMessage } from "@fdash-app/contracts";
import type { Description } from "./description.ts";
import { isPromise } from "./handler-runs.ts";
import { relabelled, renamedRecord } from "./message-places.ts";
import type { Handled } from "./part.ts";

interface Look {
  /** The drawing that the user interface has. */
  readonly told: Description | undefined;
  /** How everything is by now. */
  readonly now: () => Description | undefined;
}

/** What the log tells the author of a screen that works, but loses what users do. Each once, as it comes again and again. */
export class AuthorAdvice {
  readonly #warn: (advice: string) => void;
  readonly #told = new Set<string>();
  /** The last thing the user did that may lead to another record. */
  #step = 0;

  constructor(warn: (advice: string) => void) {
    this.#warn = warn;
  }

  /** The user did something. */
  done({ type, n }: ScreenMessage): void {
    if (type !== "change" && type !== "edit") this.#step = n;
  }

  /** The label of an element changes, so it wants a name. */
  relabelled(id: string, told: Description | undefined, drawing: Description): void {
    if (this.#told.has(id) || !drawing.isRelabelled(id, told)) return;
    this.#told.add(id);
    this.#warn(relabelled(told, drawing, id));
  }

  /**
   * The user did something with a row, which is answered at once, but it has an effect on the details only after a wait. Until then the
   * user types into those before.
   */
  watched(type: string, handled: Handled, look: () => Look): Handled {
    if (isPromise(handled)) void this.#watch(type, handled, look);
    return handled;
  }

  async #watch(type: string, handled: PromiseLike<unknown>, look: () => Look): Promise<void> {
    const handler = { cursor: "onCursor", select: "onSelect", open: "onOpen" }[type];
    if (handler === undefined || this.#told.has("late")) return;
    // The answer is drawn before anything else goes on.
    await Promise.resolve();
    const step = this.#step;
    const { told } = look();
    await Promise.resolve(handled).catch(() => undefined);
    const now = this.#step === step ? look().now() : undefined;
    if (now === undefined || recordsOf(told) === recordsOf(now) || this.#told.has("late")) return;
    this.#told.add("late");
    const what = `${handler} waited for something before it changed the \`key\` of the details`;
    this.#warn(
      `${what}, so what is typed meanwhile is stored in the record before. Change it first, then wait`,
    );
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

/** What the details of all splits are of. */
const recordsOf = (drawing: Description | undefined): string =>
  JSON.stringify(
    [...(drawing?.elements.values() ?? [])].flatMap((one) =>
      one.type === "split" ? [one.details?.record ?? null] : [],
    ),
  );
