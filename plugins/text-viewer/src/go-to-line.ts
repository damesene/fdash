/** "Go to line": asks fdash where a line begins, which counts the lines before it, and goes there. */

import type { PageText, TextEncoding, TextLine } from "@fdash-app/plugin-sdk/web";
import { progressText } from "./scan-text.ts";
import type { ToolPanel } from "./tool-panel.ts";

export interface LineTarget {
  readonly text: Pick<PageText, "lines">;
  readonly encoding: () => TextEncoding;
  readonly goTo: (line: TextLine) => Promise<unknown>;
}

const numberFormat = new Intl.NumberFormat();

/** The number typed; `undefined` when it is none. Spaces and separators of thousands are let pass. */
export function typedLine(typed: string): number | undefined {
  const digits = typed.replace(/[\s.,'\u00a0\u202f]/g, "");
  if (!/^\d{1,15}$/.test(digits)) return undefined;
  return Math.max(1, Number(digits));
}

export class GoToLine {
  readonly #target: LineTarget;
  readonly #panel: ToolPanel;
  readonly #stopButton: HTMLElement;
  #asked: AbortController | undefined;

  constructor(target: LineTarget, panel: ToolPanel, stopButton: HTMLElement) {
    this.#target = target;
    this.#panel = panel;
    this.#stopButton = stopButton;
    panel.onClosed = () => this.stop();
    stopButton.addEventListener("click", () => {
      this.stop();
      panel.say("Stopped");
    });
  }

  stop(): void {
    this.#asked?.abort();
    this.#asked = undefined;
    this.#stopButton.hidden = true;
  }

  async go(typed: string): Promise<void> {
    this.stop();
    const line = typedLine(typed);
    if (line === undefined) {
      this.#panel.say("Type the number of a line.");
      return;
    }
    const asked = new AbortController();
    this.#asked = asked;
    this.#stopButton.hidden = false;
    this.#panel.say("Counting lines…");
    try {
      const found = await this.#target.text.lines(
        { line },
        {
          encoding: this.#target.encoding(),
          signal: asked.signal,
          onProgress: (progress) => this.#panel.say(progressText("Counting lines", progress)),
        },
      );
      if (asked.signal.aborted) return;
      this.stop();
      await this.#target.goTo(found);
      if (found.line === line) this.#panel.close();
      else this.#panel.say(`The file has ${numberFormat.format(found.lines ?? found.line)} lines.`);
    } catch (error) {
      if (asked.signal.aborted) return;
      this.stop();
      this.#panel.say(`Could not count the lines: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}
