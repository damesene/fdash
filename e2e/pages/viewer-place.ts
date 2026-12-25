import { expect, type Page } from "@playwright/test";
import { Viewers } from "./viewers.ts";

interface Scrolled {
  scrollTop: number;
}

/** A line of the text viewer is lower than this: a page loaded again starts at a whole line. */
const LINE_PX = 30;

/** Where the user is in the page on screen, as the page shows it and as this device keeps it (ADR-0038). */
export class ViewerPlace {
  readonly #page: Page;

  constructor(page: Page) {
    this.#page = page;
  }

  async #scrollTop(): Promise<number> {
    const main = new Viewers(this.#page).shownFrameElement.contentFrame().getByRole("main");
    return main.evaluate((element: Scrolled) => element.scrollTop);
  }

  /** The place scrolled to, once the device keeps it: the states of the viewers' tabs hold `saved`. */
  async whenKept(saved: RegExp): Promise<number> {
    await expect.poll(() => this.#kept()).toMatch(saved);
    return this.#scrollTop();
  }

  /** The place `move` goes to, once the device keeps another one than before. */
  async whenKeptAfter(move: () => Promise<void>): Promise<number> {
    const before = await this.#kept();
    await move();
    await expect.poll(() => this.#kept()).not.toBe(before);
    return this.#scrollTop();
  }

  async scrollTo(pixels: number): Promise<void> {
    const main = new Viewers(this.#page).shownFrameElement.contentFrame().getByRole("main");
    await main.evaluate((element: Scrolled, top) => {
      element.scrollTop = top;
    }, pixels);
  }

  /** This device keeps no tab in a window of its own: a closing window's tab is closed too, a moment later. */
  async expectNoneDetached(): Promise<void> {
    await expect.poll(() => this.#kept()).toContain('"detached":[]');
  }

  #kept(): Promise<unknown> {
    return this.#page.evaluate("localStorage.getItem('fdash.workspace')");
  }

  /** The page is at the same place again, to a line. */
  async expectAt(place: number): Promise<void> {
    await expect.poll(async () => Math.abs((await this.#scrollTop()) - place)).toBeLessThan(LINE_PX);
  }
}
