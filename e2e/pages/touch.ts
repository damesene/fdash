import type { CDPSession, Locator, Page } from "@playwright/test";
import { LONG_PRESS_MS } from "../../packages/web-core/src/gestures/gesture-constants.ts";

export interface Point {
  readonly x: number;
  readonly y: number;
}

/** How long Chrome's fling after a swipe swallows taps (measured: less than 300 ms). */
const FLING_MS = 400;

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Real touch input through the Chrome DevTools Protocol (`Input.dispatchTouchEvent`): the browser
 * turns it into touch and pointer events, taps into clicks and pans into native scrolling, as on a
 * phone. Thresholds come from `web-core/gestures`, so the tests and the app agree.
 */
export class Touch {
  readonly #page: Page;
  #session: CDPSession | undefined;

  constructor(page: Page) {
    this.#page = page;
  }

  async #send(type: "touchStart" | "touchMove" | "touchEnd", point?: Point): Promise<void> {
    this.#session ??= await this.#page.context().newCDPSession(this.#page);
    await this.#session.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: point === undefined ? [] : [{ x: point.x, y: point.y, id: 1, radiusX: 4, radiusY: 4 }],
    });
  }

  /** The centre of an element, or a point at fractions of its box. */
  async pointOf(locator: Locator, fx = 0.5, fy = 0.5): Promise<Point> {
    await locator.scrollIntoViewIfNeeded();
    const box = await locator.boundingBox();
    if (box === null) throw new Error("The element has no box to touch");
    return { x: box.x + box.width * fx, y: box.y + box.height * fy };
  }

  async tap(locator: Locator): Promise<void> {
    const point = await this.pointOf(locator);
    await this.#send("touchStart", point);
    await pause(50);
    await this.#send("touchEnd");
  }

  /** Holds a finger still on the element well past the long-press time. */
  async longPress(locator: Locator): Promise<void> {
    const point = await this.pointOf(locator);
    await this.#send("touchStart", point);
    await pause(LONG_PRESS_MS + 250);
    await this.#send("touchEnd");
  }

  /** Moves a finger from one point to another in steps over `durationMs`, then lifts it. */
  async swipe(from: Point, to: Point, durationMs = 240, steps = 12): Promise<void> {
    await this.#send("touchStart", from);
    for (let step = 1; step <= steps; step += 1) {
      await pause(durationMs / steps);
      await this.#send("touchMove", {
        x: from.x + ((to.x - from.x) * step) / steps,
        y: from.y + ((to.y - from.y) * step) / steps,
      });
    }
    await pause(30);
    await this.#send("touchEnd");
    // Lifting a moving finger starts a fling; a touch during the fling only stops it (no click),
    // as on a phone. Let it end so the next tap counts.
    await pause(FLING_MS);
  }

  /** Long-presses `source`, then drags it onto the element `target` resolves to once it shows. */
  async drag(source: Locator, target: () => Locator): Promise<void> {
    const from = await this.pointOf(source);
    await this.#send("touchStart", from);
    await pause(LONG_PRESS_MS + 250);
    // A little movement starts the drag; then the drop targets are shown.
    await this.#send("touchMove", { x: from.x + 2, y: from.y + 12 });
    await pause(100);
    await this.#send("touchMove", { x: from.x + 4, y: from.y + 30 });
    const to = await this.pointOf(target());
    const steps = 10;
    for (let step = 1; step <= steps; step += 1) {
      await pause(25);
      await this.#send("touchMove", {
        x: from.x + ((to.x - from.x) * step) / steps,
        y: from.y + ((to.y - from.y) * step) / steps,
      });
    }
    await pause(100);
    await this.#send("touchEnd");
  }
}
