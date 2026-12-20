import { expect, type Locator, type Page } from "@playwright/test";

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

  /** Holds the right button over each target in turn, moving like a hand does, then releases. */
  async rightDragAcross(targets: readonly Locator[]): Promise<void> {
    const [first, ...rest] = targets;
    if (first === undefined) return;
    const mouse = this.#page.mouse;
    const start = await pointOn(first);
    await mouse.move(start.x, start.y);
    await mouse.down({ button: "right" });
    for (const target of rest) {
      const point = await pointOn(target);
      await mouse.move(point.x, point.y, { steps: 5 });
    }
    await mouse.up({ button: "right" });
  }

  /**
   * Holds the right button still on `target` until `menu` shows, then releases it. Returns where
   * the pointer was.
   */
  async holdRight(target: Locator, menu: Locator): Promise<Point> {
    const point = await pointOn(target);
    const mouse = this.#page.mouse;
    await mouse.move(point.x, point.y);
    await mouse.down({ button: "right" });
    await expect(menu).toBeVisible();
    await mouse.up({ button: "right" });
    return point;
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

  /** No browser context menu opened since {@link watchNativeMenus}. */
  async expectNoNativeMenu(): Promise<void> {
    expect(await this.#page.evaluate("window.__fdashNativeMenus")).toBe(0);
  }
}
