import { expect, type Locator, type Page } from "@playwright/test";
import { RIGHT_HOLD_MENU_MS } from "../../packages/web-core/src/gestures/gesture-constants.ts";

/** A point on the page in CSS pixels. */
export interface Point {
  readonly x: number;
  readonly y: number;
}

/** The middle of an element, a third in from its left edge (on the name of a row). */
export async function pointOn(target: Locator): Promise<Point> {
  const box = await target.boundingBox();
  if (box === null) throw new Error("The element is not on screen");
  return { x: box.x + box.width / 3, y: box.y + box.height / 2 };
}

/**
 * The mouse in file lists and tab strips, Total Commander style (owner decision 2026-12-20): the
 * right button marks, held it opens the context menu at the pointer, the middle button opens a
 * folder in a background tab or closes a tab.
 */
export class ListMouse {
  readonly #page: Page;

  constructor(page: Page) {
    this.#page = page;
  }

  async rightClick(target: Locator): Promise<void> {
    await target.click({ button: "right" });
  }

  /** A right click at a point on the page (on a bar, not a row). */
  async rightClickAt(point: Point): Promise<void> {
    await this.#page.mouse.click(point.x, point.y, { button: "right" });
  }

  /** Turns the wheel over a target (positive `dy` scrolls down, or a sideways row to the right). */
  async wheelOver(target: Locator, dy: number): Promise<void> {
    const point = await pointOn(target);
    await this.#page.mouse.move(point.x, point.y);
    await this.#page.mouse.wheel(0, dy);
  }

  /** Drags with the left button from one part of a target to another (`fx` are width fractions). */
  async dragWithin(target: Locator, fromFx: number, toFx: number): Promise<void> {
    const box = await target.boundingBox();
    if (box === null) throw new Error("The element is not on screen");
    const y = box.y + box.height / 2;
    await this.#page.mouse.move(box.x + box.width * fromFx, y);
    await this.#page.mouse.down();
    await this.#page.mouse.move(box.x + box.width * toFx, y, { steps: 10 });
    await this.#page.mouse.up();
  }

  async middleClick(target: Locator): Promise<void> {
    await target.click({ button: "middle" });
  }

  /**
   * Holds the right button over each target in turn, moving like a hand does, then releases; with
   * `ctrl`, Ctrl is held from before the press until after the release.
   */
  async rightDragAcross(targets: readonly Locator[], { ctrl = false } = {}): Promise<void> {
    const [first, ...rest] = targets;
    if (first === undefined) return;
    const mouse = this.#page.mouse;
    const start = await pointOn(first);
    await mouse.move(start.x, start.y);
    if (ctrl) await this.#page.keyboard.down("Control");
    await mouse.down({ button: "right" });
    for (const target of rest) {
      const point = await pointOn(target);
      await mouse.move(point.x, point.y, { steps: 5 });
    }
    await mouse.up({ button: "right" });
    if (ctrl) await this.#page.keyboard.up("Control");
  }

  /** A quick right click with Ctrl held (owner decision 2026-12-21); returns where the pointer was. */
  async ctrlRightClick(target: Locator): Promise<Point> {
    const point = await pointOn(target);
    const mouse = this.#page.mouse;
    await mouse.move(point.x, point.y);
    await this.#page.keyboard.down("Control");
    await mouse.down({ button: "right" });
    await mouse.up({ button: "right" });
    await this.#page.keyboard.up("Control");
    return point;
  }

  /** A quick right click; returns where the pointer was. */
  async rightClickAtCentre(target: Locator): Promise<Point> {
    const point = await pointOn(target);
    await this.#page.mouse.click(point.x, point.y, { button: "right" });
    return point;
  }

  /**
   * Holds the right button still on `target` for the hold time (on the page's clock) and until
   * `menu` shows, then releases it. Returns where the pointer was.
   */
  async holdRight(target: Locator, menu: Locator): Promise<Point> {
    const point = await pointOn(target);
    const mouse = this.#page.mouse;
    await mouse.move(point.x, point.y);
    await mouse.down({ button: "right" });
    await this.#page.clock.runFor(RIGHT_HOLD_MENU_MS);
    await expect(menu).toBeVisible();
    await mouse.up({ button: "right" });
    return point;
  }

  /** {@link holdRight} as Windows does it: the browser's `contextmenu` comes after the release. */
  async holdRightAsWindows(target: Locator, menu: Locator): Promise<Point> {
    const point = await this.holdRight(target, menu);
    await this.browserMenuEventAt(point);
    return point;
  }

  /** Presses the right button on `target` and keeps it held; returns where the pointer is. */
  async pressRight(target: Locator): Promise<Point> {
    const point = await pointOn(target);
    await this.#page.mouse.move(point.x, point.y);
    await this.#page.mouse.down({ button: "right" });
    return point;
  }

  async releaseRight(): Promise<void> {
    await this.#page.mouse.up({ button: "right" });
  }

  /** Moves the pointer, the buttons held as they are, to `target` in steps like a hand does. */
  async moveTo(target: Locator): Promise<void> {
    const point = await pointOn(target);
    await this.#page.mouse.move(point.x, point.y, { steps: 5 });
  }

  /**
   * The ring that fills beside the pointer while the right button is held on a row (decorative,
   * `aria-hidden`, so found by its `data-testid`).
   */
  get holdIndicator(): Locator {
    return this.#page.getByTestId("hold-indicator");
  }

  /** The ring shows just right of and below `point` (the pointer does not cover it). */
  async expectHoldIndicatorBeside(point: Point): Promise<void> {
    await expect(this.holdIndicator).toBeVisible();
    const box = await this.holdIndicator.boundingBox();
    if (box === null) throw new Error("The hold indicator is not on screen");
    expect(box.x).toBeGreaterThan(point.x);
    expect(box.y).toBeGreaterThan(point.y);
    expect(box.x - point.x).toBeLessThan(box.width);
    expect(box.y - point.y).toBeLessThan(box.height);
  }

  /**
   * Counts the browser's own context menus from now on: `contextmenu` events nobody prevented
   * (the page cannot see the native menu itself, only that nothing kept it away).
   */
  async watchNativeMenus(): Promise<void> {
    await this.#page.evaluate(`
      window.__fdashNativeMenus = 0;
      window.addEventListener("contextmenu", (event) => {
        if (!event.defaultPrevented) window.__fdashNativeMenus += 1;
      });
    `);
  }

  /**
   * The `contextmenu` event a browser sends at `point`, aimed like a real one at the element hit
   * there. Linux and macOS send it on the press (Playwright's Chromium does that itself); Windows
   * sends it on the release, which Playwright does not, so tests send it after `mouse.up` here.
   */
  async browserMenuEventAt(point: Point): Promise<void> {
    await this.#page.evaluate(`(() => {
      const target = document.elementFromPoint(${point.x}, ${point.y}) ?? document.documentElement;
      target.dispatchEvent(new MouseEvent("contextmenu", {
        bubbles: true, cancelable: true, composed: true, button: 2, buttons: 0,
        clientX: ${point.x}, clientY: ${point.y},
      }));
    })()`);
  }

  /** A right click at a point as Windows sends it: press, release, then `contextmenu`. */
  async rightClickAsWindows(point: Point): Promise<void> {
    const mouse = this.#page.mouse;
    await mouse.move(point.x, point.y);
    await mouse.down({ button: "right" });
    await mouse.up({ button: "right" });
    await this.browserMenuEventAt(point);
  }

  /** No browser context menu opened since {@link watchNativeMenus}. */
  async expectNoNativeMenu(): Promise<void> {
    await this.expectNativeMenus(0);
  }

  /** How many browser context menus opened since {@link watchNativeMenus} (text fields keep theirs). */
  async expectNativeMenus(count: number): Promise<void> {
    expect(await this.#page.evaluate("window.__fdashNativeMenus")).toBe(count);
  }
}
