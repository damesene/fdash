import type { CDPSession, Locator, Page } from "@playwright/test";
import { LONG_PRESS_MS, PAGE_SETTLE_MAX_MS } from "../../packages/web-core/src/gestures/gesture-constants.ts";

export interface Point {
  readonly x: number;
  readonly y: number;
}

/** What `releaseWatching` reads from the watched element (the e2e code has no DOM types). */
interface FrameElement {
  readonly isConnected: boolean;
  getBoundingClientRect(): { readonly x: number };
  readonly ownerDocument: {
    readonly defaultView: { requestAnimationFrame(callback: () => void): number } | null;
  };
}

/** What `#settle` keeps in the page between its checks (the e2e code has no DOM types). */
interface QuietWindow {
  __e2eQuiet?: { scrolls: number; seen: number; still: number };
  readonly document: {
    addEventListener(
      type: "scroll",
      listener: () => void,
      options: { capture: boolean; passive: boolean },
    ): void;
  };
}

/** Consecutive frames without a scroll event after which the page's own scrolling is at rest. */
const QUIET_FRAMES = 6;

/**
 * Real touch input through the Chrome DevTools Protocol (`Input.dispatchTouchEvent`): the browser
 * turns it into touch and pointer events, taps into clicks and pans into native scrolling, as on a
 * phone. Thresholds come from `web-core/gestures`, so the tests and the app agree.
 *
 * Time is the page's clock, never real waiting (docs/testing.md "Time and motion"): a hold or the
 * pace of a move advances it (`page.clock.runFor`), firing the app's timers due, and every touch
 * event carries that clock's time as its timestamp, so the browser and the app (`event.timeStamp`,
 * speeds, the tab strip's long-press) see the gesture at the pace it describes.
 */
export class Touch {
  readonly #page: Page;
  #session: CDPSession | undefined;

  constructor(page: Page) {
    this.#page = page;
  }

  async #send(type: "touchStart" | "touchMove" | "touchEnd", point?: Point): Promise<void> {
    await this.#sendAll(type, point === undefined ? [] : [point]);
  }

  /** A touch event with every finger on the screen (finger ids 1, 2, ... in order). */
  async #sendAll(type: "touchStart" | "touchMove" | "touchEnd", points: readonly Point[]): Promise<void> {
    this.#session ??= await this.#page.context().newCDPSession(this.#page);
    // The page clock's time: the event happened when the gesture's own timeline says.
    const now = Number(await this.#page.evaluate("Date.now()"));
    await this.#session.send("Input.dispatchTouchEvent", {
      type,
      timestamp: now / 1000,
      touchPoints: points.map((point, index) => ({
        x: point.x,
        y: point.y,
        id: index + 1,
        radiusX: 4,
        radiusY: 4,
      })),
    });
  }

  /** Lets `ms` pass on the page's clock while the fingers stay as they are. */
  async rest(ms: number): Promise<void> {
    await this.#page.clock.runFor(ms);
  }

  /**
   * After a finger lifted: lets the pages' glide run its course on the page's clock, then waits
   * until the browser's own scrolling (a fling, which runs on real frames) is at rest: no scroll
   * event for {@link QUIET_FRAMES} frames.
   */
  async #settle(): Promise<void> {
    await this.rest(PAGE_SETTLE_MAX_MS);
    await this.#page.waitForFunction(
      (frames: number) => {
        const view = globalThis as unknown as QuietWindow;
        if (view.__e2eQuiet === undefined) {
          const quiet = { scrolls: 0, seen: 0, still: 0 };
          view.__e2eQuiet = quiet;
          view.document.addEventListener(
            "scroll",
            () => {
              quiet.scrolls += 1;
            },
            { capture: true, passive: true },
          );
        }
        const quiet = view.__e2eQuiet;
        if (quiet.scrolls !== quiet.seen) {
          quiet.seen = quiet.scrolls;
          quiet.still = 0;
          return false;
        }
        quiet.still += 1;
        if (quiet.still < frames) return false;
        quiet.still = 0;
        return true;
      },
      QUIET_FRAMES,
      { polling: "raf" },
    );
  }

  /**
   * While a finger rests at `first`, puts a second finger down at `second`, then lifts both (a
   * pinch or a stray touch) and waits until the page is quiet.
   */
  async secondFingerThenLift(first: Point, second: Point): Promise<void> {
    await this.#sendAll("touchStart", [first, second]);
    await this.rest(60);
    await this.#sendAll("touchEnd", []);
    await this.#settle();
  }

  /** The centre of an element, or a point at fractions of its box. */
  async pointOf(locator: Locator, fx = 0.5, fy = 0.5): Promise<Point> {
    await locator.scrollIntoViewIfNeeded();
    const box = await locator.boundingBox();
    if (box === null) throw new Error("The element has no box to touch");
    return { x: box.x + box.width * fx, y: box.y + box.height * fy };
  }

  async tap(locator: Locator): Promise<void> {
    await this.holdAt(await this.pointOf(locator), 50);
  }

  /** Holds a finger still on the element well past the long-press time. */
  async longPress(locator: Locator): Promise<void> {
    await this.holdAt(await this.pointOf(locator), LONG_PRESS_MS + 250);
  }

  /** Holds a finger still at a point for `ms` (on the page's clock), then lifts it. */
  async holdAt(point: Point, ms: number): Promise<void> {
    await this.#send("touchStart", point);
    await this.rest(ms);
    await this.#send("touchEnd");
  }

  /** Moves a finger from one point to another in steps over `durationMs`, then lifts it. */
  async swipe(from: Point, to: Point, durationMs = 240, steps = 12): Promise<void> {
    await this.press(from);
    await this.moveTo(from, to, durationMs, steps);
    // The finger rests before it lifts, so the browser starts no fling: a touch during a fling
    // only stops it (no click), as on a phone. Then wait until the page is quiet.
    await this.release(to);
  }

  /** Puts a finger down at a point and keeps it there (see {@link moveTo} and {@link release}). */
  async press(point: Point): Promise<void> {
    await this.#send("touchStart", point);
  }

  /** Moves a finger that is down from one point to another in steps over `durationMs`. */
  async moveTo(from: Point, to: Point, durationMs = 240, steps = 12): Promise<void> {
    for (let step = 1; step <= steps; step += 1) {
      await this.rest(durationMs / steps);
      await this.#send("touchMove", {
        x: from.x + ((to.x - from.x) * step) / steps,
        y: from.y + ((to.y - from.y) * step) / steps,
      });
    }
  }

  /** Lifts a finger that rests at `point` (it rests first, so no fling starts). */
  async release(point: Point): Promise<void> {
    for (let rest = 0; rest < 3; rest += 1) {
      await this.rest(40);
      await this.#send("touchMove", point);
    }
    await this.#send("touchEnd");
    await this.#settle();
  }

  /**
   * A quick flick: the finger moves and lifts while still moving, as a hand does, so the browser
   * may start a fling of its own from the gesture's last movement. Waits until the page is quiet.
   */
  async flick(from: Point, to: Point, durationMs = 120, steps = 8): Promise<void> {
    await this.press(from);
    await this.moveTo(from, to, durationMs, steps);
    await this.#send("touchEnd");
    await this.#settle();
  }

  /** Lifts a finger that rests at `point` without waiting for the page to become quiet. */
  async releaseAtOnce(point: Point): Promise<void> {
    for (let rest = 0; rest < 3; rest += 1) {
      await this.rest(40);
      await this.#send("touchMove", point);
    }
    await this.#send("touchEnd");
  }

  /**
   * Lifts a finger that rests at `point` and returns the left edge of `watched` on every frame
   * until the page is quiet, to see how it moves after the release.
   */
  async releaseWatching(point: Point, watched: Locator): Promise<number[]> {
    for (let rest = 0; rest < 3; rest += 1) {
      await this.rest(40);
      await this.#send("touchMove", point);
    }
    const frames = await watched.evaluateHandle((element: FrameElement) => {
      const positions: number[] = [];
      const view = element.ownerDocument.defaultView;
      // Until the element leaves the page (a page that turned away may be replaced).
      const record = () => {
        if (!element.isConnected) return;
        positions.push(element.getBoundingClientRect().x);
        if (positions.length < 60) view?.requestAnimationFrame(record);
      };
      view?.requestAnimationFrame(record);
      return positions;
    });
    await this.#send("touchEnd");
    await this.#settle();
    return frames.jsonValue();
  }

  /**
   * Long-presses `source` and drags it with the finger down: onto each stop in turn (resolved when
   * the finger gets there, so a stop may appear on the way), resting `holdMs` on each. `beforeRelease`
   * runs while the finger rests on the last stop; then the finger lifts.
   */
  async dragThrough(
    source: Locator,
    stops: readonly { readonly target: () => Locator; readonly holdMs: number }[],
    beforeRelease?: () => Promise<void>,
  ): Promise<void> {
    let at = await this.pointOf(source);
    await this.#send("touchStart", at);
    await this.rest(LONG_PRESS_MS + 250);
    // A little movement after the long-press: the drag starts.
    await this.#send("touchMove", { x: at.x + 2, y: at.y + 4 });
    await this.rest(100);
    for (const stop of stops) {
      const to = await this.#pointWithoutScrolling(stop.target());
      const steps = 10;
      for (let step = 1; step <= steps; step += 1) {
        await this.rest(25);
        await this.#send("touchMove", {
          x: at.x + ((to.x - at.x) * step) / steps,
          y: at.y + ((to.y - at.y) * step) / steps,
        });
      }
      at = to;
      await this.rest(stop.holdMs);
      // A finger is never quite still: the rest keeps reporting where it is.
      await this.#send("touchMove", at);
    }
    await beforeRelease?.();
    await this.#send("touchEnd");
  }

  /** The centre of an element in view; during a drag nothing may scroll the page for it. */
  async #pointWithoutScrolling(locator: Locator): Promise<Point> {
    await locator.waitFor({ state: "visible" });
    const box = await locator.boundingBox();
    if (box === null) throw new Error("The element has no box to touch");
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  }
}
