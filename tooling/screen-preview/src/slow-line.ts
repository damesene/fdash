import type { ScreenMessage, ScreenUpdate } from "@fdash-app/contracts";
import type { ScreenDefinition } from "@fdash-app/plugin-sdk/screen";
import { ScreenSession } from "@fdash-app/web-core";
import { expect } from "vitest";
import { TestSession } from "../../../packages/plugin-sdk/src/testing/test-session.ts";

/** A user in front of a screen whose plugin is `delay` ms away in each direction. */
export class SlowLine {
  readonly #plugin: TestSession;
  readonly #delay: number;
  readonly user: ScreenSession;
  #now = 0;
  #n = 0;
  #heard = 0;
  /** What is on its way, by when it arrives. */
  #coming: { readonly at: number; readonly message?: ScreenMessage; readonly update?: ScreenUpdate }[] = [];

  /** Everything that a user could have read as lost. */
  told = "";

  constructor(definition: ScreenDefinition, delay: number) {
    this.#plugin = new TestSession(definition, {}, {});
    this.#delay = delay;
    this.user = new ScreenSession(
      (message) => {
        this.#n += 1;
        this.#coming.push({ at: this.#now + this.#delay, message: { ...message, n: this.#n } });
        return this.#n;
      },
      () => undefined,
    );
  }

  async wait(ms: number): Promise<void> {
    const end = this.#now + ms;
    while (this.#now < end || this.#coming.some(({ at }) => at <= end)) {
      const [next] = this.#coming.sort((one, other) => one.at - other.at);
      if (next !== undefined && next.at <= this.#now) {
        this.#coming.shift();
        if (next.message !== undefined) this.#plugin.session.receive([next.message]);
        if (next.update !== undefined) {
          expect(this.user.update(next.update).ok).toBe(true);
          const banners = [...this.user.view.screen.elements.values()].filter(
            ({ type }) => type === "banner",
          );
          this.told += JSON.stringify([banners, this.user.view.notices]);
        }
        await this.#pass(0);
      } else await this.#pass(Math.min(10, end - this.#now, (next?.at ?? end) - this.#now));
    }
  }

  /** Until all is said, answered and drawn. */
  async settle(): Promise<void> {
    await this.wait(2 * this.#delay + 100);
    for (let turn = 0; turn < 1_000 && !this.user.isSettled; turn += 1) await this.wait(100);
    expect(this.user.isSettled).toBe(true);
  }

  async #pass(ms: number): Promise<void> {
    await this.#plugin.pass(ms);
    this.#now += ms;
    this.#take();
  }

  #take(): void {
    for (const update of this.#plugin.updates.slice(this.#heard))
      this.#coming.push({ at: this.#now + this.#delay, update });
    this.#heard = this.#plugin.updates.length;
  }

  id(label: string): string {
    const found = [...this.user.view.screen.elements.values()].find(
      (one) => "label" in one && one.label === label,
    );
    return found?.id ?? "";
  }

  /** What the log of the plugin says. */
  get log(): readonly string[] {
    return this.#plugin.log;
  }

  shown(label: string): string {
    const element = this.user.view.screen.elements.get(this.id(label));
    const own = element?.type === "textField" ? element.value : "";
    return String(this.user.view.drafts.get(this.id(label))?.value ?? own);
  }

  /** Types letter by letter; the first one takes the place of the text, as after Tab. */
  async type(label: string, text: string, gaps: () => number): Promise<void> {
    let isFirst = true;
    for (const letter of text) {
      const old = this.shown(label);
      const value = isFirst ? letter : old + letter;
      this.user.change(this.id(label), value, { from: isFirst ? 0 : old.length, caret: value.length });
      expect(this.shown(label)).toBe(value);
      isFirst = false;
      await this.wait(gaps());
    }
  }
}
