import { expect, type Locator, type Page, type Route } from "@playwright/test";

/** Pixels of the square that is compared, and its distance from the bottom left corner. */
const SPOT = 6;
const MARGIN = 3;

/** What is really on the screen, in pixels: the background a panel shows while a plugin's page loads. */
export class Painted {
  readonly #page: Page;

  constructor(page: Page) {
    this.#page = page;
  }

  /** The bottom left corner of `one` is painted exactly like that of `other`; both are empty there. */
  async expectSameBackground(one: Locator, other: Locator): Promise<void> {
    await expect
      .poll(async () => (await this.#corner(one)).equals(await this.#corner(other)), {
        message: "both have the same background",
      })
      .toBe(true);
  }

  async #corner(element: Locator): Promise<Buffer> {
    const box = await element.boundingBox();
    if (box === null) throw new Error("The element is not shown");
    return this.#page.screenshot({
      clip: {
        x: Math.ceil(box.x) + MARGIN,
        y: Math.floor(box.y + box.height) - MARGIN - SPOT,
        width: SPOT,
        height: SPOT,
      },
    });
  }

  /** Holds the documents of plugins' pages, so their frames stay empty as on a slow connection, until `release`. */
  async holdPages(): Promise<{
    readonly expectHeld: () => Promise<void>;
    readonly release: () => Promise<void>;
  }> {
    const held: Route[] = [];
    const matches = (url: URL) => /\/plugins\/[^/]+\/[^/]+\/assets\/.+\.html$/.test(url.pathname);
    const hold = (route: Route) => {
      held.push(route);
    };
    await this.#page.route(matches, hold);
    return {
      expectHeld: () => expect.poll(() => held.length).toBeGreaterThan(0),
      release: async () => {
        await this.#page.unroute(matches, hold);
        for (const route of held.splice(0)) await route.continue().catch(() => undefined);
      },
    };
  }
}
