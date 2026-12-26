import type { ScreenUserMessage } from "@fdash-app/contracts";
import type { Description } from "./description.ts";

/**
 * Since which update the user interface has each element. The user acted on what they saw: something done to an
 * element that is another one by now was not meant for it.
 */
export class ElementAges {
  readonly #known = new Map<string, { readonly identity: string; readonly since: number }>();
  /** What the user pressed last, and the update they had then. */
  #pressed: { readonly what: string; readonly version: number } | undefined;

  told(drawing: Description, version: number): void {
    for (const id of drawing.elements.keys()) {
      const identity = drawing.identityOf(id) ?? "";
      if (this.#known.get(id)?.identity !== identity) this.#known.set(id, { identity, since: version });
    }
    for (const id of this.#known.keys()) if (!drawing.elements.has(id)) this.#known.delete(id);
  }

  isAnother({ id, seen }: ScreenUserMessage, told: Description | undefined, newest: Description): boolean {
    const now = newest.identityOf(id);
    return now === undefined || told?.identityOf(id) !== now || seen < (this.#known.get(id)?.since ?? 0);
  }

  pressed(message: ScreenUserMessage, version: number): void {
    this.#pressed = { what: whatOf(message), version };
  }

  /** The second half of a double-click: the first did what it should, so nothing is lost. */
  isRepeated(message: ScreenUserMessage): boolean {
    return this.#pressed?.what === whatOf(message) && message.seen <= this.#pressed.version;
  }
}

const whatOf = (message: ScreenUserMessage) => {
  const { type, id } = message;
  if (type === "press") return JSON.stringify([type, id, message.row, message.action]);
  return JSON.stringify([type, id, type === "open" ? message.row : undefined]);
};
