import { expect, type Locator, type Page } from "@playwright/test";
import { PULL_TO_REFRESH_PX } from "../../packages/web-core/src/gestures/gesture-constants.ts";
import type { SinglePager } from "./single-pager.ts";

/**
 * Pull to refresh on a phone (the feature module `pull-to-refresh`, brief 11.7 item 10): pulling
 * the shown list down at its top, and the spinner that follows the finger.
 */
export class PullToRefresh {
  readonly #page: Page;
  readonly #pager: SinglePager;

  constructor(page: Page, pager: SinglePager) {
    this.#page = page;
    this.#pager = pager;
  }

  /** The spinner (decorative; its state is announced by a status). */
  get spinner(): Locator {
    return this.#page.getByTestId("pull-spinner");
  }

  /** The spoken state: "Pull down to refresh", "Release to refresh", "Refreshing". */
  get status(): Locator {
    return this.#page.getByRole("status", { name: "Pull to refresh" });
  }

  /** Pulls the list down from its top by `distance` px (twice the threshold by default), and lets go. */
  async pull(distance = PULL_TO_REFRESH_PX * 2): Promise<void> {
    const from = await this.#top();
    await this.#pager.touch.swipe(from, { x: from.x, y: from.y + distance }, 400, 16);
  }

  /**
   * Pulls the list down by `distance` px and holds the finger there; `release` lets go. Between
   * the two a test checks the spinner (armed or not).
   */
  async pullAndHold(distance: number): Promise<{ readonly release: () => Promise<void> }> {
    const from = await this.#top();
    const to = { x: from.x, y: from.y + distance };
    await this.#pager.touch.press(from);
    await this.#pager.touch.moveTo(from, to, 300, 12);
    return { release: () => this.#pager.touch.release(to) };
  }

  /** The spinner shows `phase` (`idle`, `pulling`, `armed`, `refreshing`) and the matching status. */
  async expectPhase(phase: "idle" | "pulling" | "armed" | "refreshing"): Promise<void> {
    await expect(this.spinner).toHaveAttribute("data-phase", phase);
    const spoken = {
      idle: "",
      pulling: "Pull down to refresh",
      armed: "Release to refresh",
      refreshing: "Refreshing",
    };
    await expect(this.status).toHaveText(spoken[phase]);
  }

  /**
   * The refresh's spin ends: the spinner turns at least a minimum time (`MIN_SPIN_MS`), which
   * passes on the page's clock (a tenth of a second on each look) instead of in real time.
   */
  async expectSpinEnds(): Promise<void> {
    await expect
      .poll(async () => {
        await this.#page.clock.runFor(100);
        return this.spinner.getAttribute("data-phase");
      })
      .toBe("idle");
    await this.expectPhase("idle");
  }

  /** A point near the top of the shown list, once the pages are at rest. */
  async #top() {
    await this.#pager.expectSettled();
    return this.#pager.touch.pointOf(this.#pager.list, 0.5, 0.15);
  }
}
