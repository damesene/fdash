import type { ScreenMessage } from "@fdash-app/contracts";
import { labelOf, type ScreenDescription } from "./description.ts";
import type { Unstored } from "./unstored.ts";

interface Paste {
  readonly id: string;
  readonly text: string;
  /** Of the message, once it was said. */
  n: number;
}

type Lines = Extract<ScreenMessage, { type: "paste" }>["lines"];

/** What was pasted, as the user can paste it again. */
export const pastedText = (lines: Lines): string => lines.map((cells) => cells.join("\t")).join("\n");

/** Pasted cells, until they are answered. */
export class Pastes {
  #waiting: readonly Paste[] = [];

  /** Answers where the number of its message belongs. */
  add(id: string, lines: Lines): { n: number } {
    const paste = { id, text: pastedText(lines), n: Number.POSITIVE_INFINITY };
    this.#waiting = [...this.#waiting, paste];
    return paste;
  }

  answered(answers: number): void {
    this.#waiting = this.#waiting.filter(({ n }) => n > answers);
  }

  unstored({ elements }: ScreenDescription): readonly Unstored[] {
    return this.#waiting.map(({ id, text }) => {
      const label = labelOf(elements.get(id));
      return { id, type: "table", label, draft: { value: text }, mayReturn: false, isWaiting: true };
    });
  }
}
