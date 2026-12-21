import { expect, type Locator } from "@playwright/test";

/** What `accentLine` reads of a tab (the e2e code has no DOM types). */
interface StyledElement {
  readonly ownerDocument: {
    readonly defaultView: { getComputedStyle(element: unknown): { readonly boxShadow: string } } | null;
  };
}

/** A tab's box shadow as the page computes it (the accent line is an inset shadow on its top). */
function boxShadowOf(element: StyledElement): string {
  return element.ownerDocument.defaultView?.getComputedStyle(element).boxShadow ?? "";
}

/**
 * The tab design of one tab strip (owner decision 2026-12-21): no folder icon on a tab, a lock on
 * a locked one, a close button at the active tab's end (and on a hovered one with a mouse), the
 * start and end of the path on tabs whose names repeat, the accent line on the active panel's tab.
 */
export class TabLooks {
  readonly #strip: Locator;
  readonly #press: (target: Locator) => Promise<void>;

  /** `press` presses a control: a mouse click by default, a finger's tap on a phone. */
  constructor(strip: Locator, press: (target: Locator) => Promise<void> = (target) => target.click()) {
    this.#strip = strip;
    this.#press = press;
  }

  #tab(name: string): Locator {
    return this.#strip.getByRole("tab", { name, exact: true });
  }

  /** The close button of the tab titled `title`, named "Close <title>". */
  closeButton(title: string): Locator {
    return this.#strip.getByRole("button", { name: `Close ${title}`, exact: true });
  }

  /** Closes the tab titled `title` with its close button. */
  async close(title: string): Promise<void> {
    await this.#press(this.closeButton(title));
  }

  /** The tabs named `names` draw no icon: just their text (no folder icon, owner 2026-12-21). */
  async expectNoIcons(names: readonly string[]): Promise<void> {
    for (const name of names) await expect(this.#tab(name).getByTestId("tab-icon")).toHaveCount(0);
  }

  /** The tab `name` draws one icon (the roots tab's drive, a locked tab's lock). */
  async expectOneIcon(name: string): Promise<void> {
    await expect(this.#tab(name).getByTestId("tab-icon")).toHaveCount(1);
  }

  /** The tab named `name` (its accessible name) shows `text`. */
  async expectShows(name: string, text: string): Promise<void> {
    await expect(this.#tab(name)).toHaveText(text);
  }

  /** Whether the tab `name` carries the accent line along its top (an inset box shadow). */
  async hasAccent(name: string): Promise<boolean> {
    const shadow = await this.#tab(name).evaluate(boxShadowOf);
    return shadow.includes("inset");
  }

  /** Hovers the tab `name` with the mouse (its close button shows). */
  async hover(name: string): Promise<void> {
    await this.#tab(name).hover();
  }
}
