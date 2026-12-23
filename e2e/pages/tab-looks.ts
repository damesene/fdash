import { expect, type Locator } from "@playwright/test";
import {
  type Box,
  boxOf,
  expectEmbeddedTarget,
  measureTarget,
  rewrap,
  type Target,
} from "./embedded-targets.ts";

/** What `boxShadowOf` reads of a tab (the e2e code has no DOM types). */
interface StyledElement {
  readonly parentElement: StyledElement | null;
  readonly ownerDocument: {
    readonly defaultView: { getComputedStyle(element: unknown): { readonly boxShadow: string } } | null;
  };
}

/**
 * The box shadows of a tab and of its frame (the element drawing the browser tab around the tab
 * and its close button) as the page computes them; the accent line is an inset shadow on top.
 */
function boxShadowOf(element: StyledElement): string {
  const view = element.ownerDocument.defaultView;
  const frame = element.parentElement;
  return [element, ...(frame === null ? [] : [frame])]
    .map((e) => view?.getComputedStyle(e).boxShadow ?? "")
    .join(" ");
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

  /**
   * The close button of the tab titled `title`, named "Close <title>", while it is shown. It is
   * hidden from assistive technology (a tab list holds only tabs, m6-accessibility item 18).
   */
  closeButton(title: string): Locator {
    return this.#strip
      .getByRole("button", { name: `Close ${title}`, exact: true, includeHidden: true })
      .filter({ visible: true });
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

  /**
   * The close button of the tab titled `title`: a target at least `minSize` across (and down, as
   * far as its tab allows) inside its tab's frame, clear of every other tab (owner decision
   * 2026-12-21).
   */
  async expectCloseTarget(title: string, minSize = 0): Promise<Target> {
    const apart: Box[] = [];
    for (const tab of await this.#strip.getByRole("tab").all()) {
      if ((await tab.getAttribute("aria-label")) !== title) apart.push(await boxOf(tab));
    }
    return expectEmbeddedTarget(this.closeButton(title), apart, minSize);
  }

  /** The close button's target and its host as measured, without expectations. */
  measureClose(title: string): Promise<Target> {
    return measureTarget(this.closeButton(title));
  }

  /**
   * Moves the close button of `title` `depth` wrappers deep in its frame (with `clipWidth`, into a
   * wrapper that clips): the target's geometry does not rely on the button being the frame's
   * child. Changes the DOM behind React, so only at a test's end.
   */
  async rewrapClose(title: string, depth: number, clipWidth?: number): Promise<void> {
    await rewrap(this.closeButton(title), depth, clipWidth);
  }

  /** Hovers the tab `name` with the mouse (its close button shows). */
  async hover(name: string): Promise<void> {
    await this.#tab(name).hover();
  }
}
