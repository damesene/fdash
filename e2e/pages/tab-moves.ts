import { expect, type Locator, type Page } from "@playwright/test";
import { LONG_PRESS_MS } from "../../packages/web-core/src/gestures/gesture-constants.ts";
import type { Point, Touch } from "./touch.ts";

/** What `expectCursor` reads in the page (the e2e code is compiled without the DOM types). */
interface CursorWindow {
  readonly document: { elementFromPoint(x: number, y: number): unknown };
  getComputedStyle(element: unknown): { readonly cursor: string };
}

/** Which part of a target tab the pointer goes to: its left or right edge area, or its centre. */
export type TabSide = "start" | "end" | "centre";
const FRACTION: Record<TabSide, number> = { start: 0.15, end: 0.85, centre: 0.5 };

/**
 * Moving tabs (owner decision 2026-12-22): dragging a tab within its strip reorders it, onto the
 * other panel's strip moves it there (Ctrl copies it), an accent marker shows where it will go,
 * Escape cancels; a finger drags a tab after a long-press. The strips also cope with more tabs
 * than fit: the active tab stays in view, an end that hides tabs fades, and "All tabs" lists them.
 */
export class TabMoves {
  readonly #page: Page;
  /** Where the mouse pointer was last moved by a drag here. */
  #at: Point = { x: 0, y: 0 };

  constructor(page: Page) {
    this.#page = page;
  }

  /** The tabs' accessible names in order (a tab may show an icon instead of its name). */
  async expectNames(tabs: Locator, names: readonly string[]): Promise<void> {
    await expect
      .poll(async () => Promise.all((await tabs.all()).map((tab) => tab.getAttribute("aria-label"))))
      .toEqual(names);
  }

  /** The bar showing where a dragged tab will go (decorative, so by test id). */
  get marker(): Locator {
    return this.#page.getByTestId("tab-insertion-marker");
  }

  async #point(target: Locator | Point, side: TabSide): Promise<Point> {
    if (!("boundingBox" in target)) return target;
    const box = await target.boundingBox();
    if (box === null) throw new Error("The tab to drag to is not shown");
    return { x: box.x + box.width * FRACTION[side], y: box.y + box.height / 2 };
  }

  /**
   * A point past a strip's tabs (owner decision 2026-12-22: the whole strip area takes a dragged
   * tab), at the strip's height: halfway through the header's empty space from the strip's end
   * (after the New tab button) to `end`, the x where its area ends (its panel's right edge, the
   * window's on a phone); where the strip fills the area, 2 px before `end`.
   */
  async pastStrip(strip: Locator, end: number): Promise<Point> {
    const box = await strip.boundingBox();
    if (box === null) throw new Error("The strip is not shown");
    const after = box.x + box.width;
    const x = end - after >= 16 ? (after + end) / 2 : end - 2;
    return { x, y: box.y + box.height / 2 };
  }

  /** The right edge of a region (a panel), for `pastStrip`. */
  async rightEdge(region: Locator): Promise<number> {
    const box = await region.boundingBox();
    if (box === null) throw new Error("The region is not shown");
    return box.x + box.width;
  }

  /** The window's width, for `pastStrip` on a phone. */
  async windowWidth(): Promise<number> {
    const size = this.#page.viewportSize();
    if (size === null) throw new Error("The page has no viewport size");
    return size.width;
  }

  /**
   * The mouse pointer's look where the pointer is now (the element under it, its computed
   * `cursor`): `grabbing` while a tab is dragged, `copy` with Ctrl held (owner decision 2026-12-22).
   */
  async expectCursor(cursor: "grabbing" | "copy"): Promise<void> {
    await expect.poll(() => this.#cursor()).toBe(cursor);
  }

  /** After the drag the pointer has its usual look again, neither `grabbing` nor `copy`. */
  async expectDragCursorGone(): Promise<void> {
    await expect.poll(async () => ["grabbing", "copy"].includes(await this.#cursor())).toBe(false);
  }

  #cursor(): Promise<string> {
    return this.#page.evaluate(({ x, y }) => {
      const page = globalThis as unknown as CursorWindow;
      const element = page.document.elementFromPoint(x, y);
      return element === null ? "" : page.getComputedStyle(element).cursor;
    }, this.#at);
  }

  /** Presses or releases Ctrl (copy instead of move) in the middle of a drag. */
  async holdCopyKey(down: boolean): Promise<void> {
    if (down) await this.#page.keyboard.down("Control");
    else await this.#page.keyboard.up("Control");
  }

  /**
   * Presses the tab `from` with the mouse and moves it in steps over `target` (`side` of it);
   * `whileOver` runs there, then it drops (with Ctrl held when `copy`) or, with `cancel`, Escape
   * ends the drag first.
   */
  async drag(
    from: Locator,
    target: Locator | Point,
    options: {
      readonly side?: TabSide;
      readonly copy?: boolean;
      readonly cancel?: boolean;
      readonly whileOver?: () => Promise<void>;
    } = {},
  ): Promise<void> {
    const start = await this.#point(from, "centre");
    const mouse = this.#page.mouse;
    await mouse.move(start.x, start.y);
    await mouse.down();
    const to = await this.#point(target, options.side ?? "centre");
    await mouse.move(to.x, to.y, { steps: 12 });
    // Look again after the steps: the strip may have scrolled under the pointer.
    const settled = await this.#point(target, options.side ?? "centre");
    await mouse.move(settled.x, settled.y, { steps: 2 });
    this.#at = settled;
    await options.whileOver?.();
    if (options.cancel === true) await this.#page.keyboard.press("Escape");
    if (options.copy === true) await this.#page.keyboard.down("Control");
    await mouse.up();
    if (options.copy === true) await this.#page.keyboard.up("Control");
  }

  /**
   * Presses the tab `from` with the mouse and rests near the strip's `end` (a few pixels inside)
   * for `restMs`, so the strip scrolls, then drops there.
   */
  async dragToStripEnd(from: Locator, strip: Locator, end: "start" | "end", restMs: number): Promise<void> {
    const start = await this.#point(from, "centre");
    const box = await strip.boundingBox();
    if (box === null) throw new Error("The strip is not shown");
    const x = end === "end" ? box.x + box.width - 4 : box.x + 4;
    const y = box.y + box.height / 2;
    const mouse = this.#page.mouse;
    await mouse.move(start.x, start.y);
    await mouse.down();
    await mouse.move(x, y, { steps: 12 });
    for (let waited = 0; waited < restMs; waited += 100) {
      await this.#page.clock.runFor(100);
      await mouse.move(x, y + (waited % 200 === 0 ? 1 : 0));
    }
    await mouse.up();
  }

  /**
   * With a finger: a long-press on `from`, then moved to a few pixels inside the strip's `end`,
   * resting there for `restMs` (the finger reporting where it is), so the strip scrolls; lifted.
   */
  async touchDragToStripEnd(
    touch: Touch,
    from: Locator,
    strip: Locator,
    end: "start" | "end",
    restMs: number,
  ): Promise<void> {
    // Near the tab's start: on the shown tab, its close button's target covers the name's end.
    const start = await touch.pointOf(from, 0.2);
    const box = await strip.boundingBox();
    if (box === null) throw new Error("The strip is not shown");
    const to = { x: end === "end" ? box.x + box.width - 4 : box.x + 4, y: box.y + box.height / 2 };
    await touch.press(start);
    await touch.rest(LONG_PRESS_MS + 250);
    await touch.moveTo(start, to, 300, 12);
    for (let waited = 0; waited < restMs; waited += 100) {
      await touch.rest(100);
      await touch.moveTo(to, { x: to.x, y: to.y + (waited % 200 === 0 ? 1 : 0) }, 0, 1);
    }
    await touch.release(to);
  }

  /** With a finger: a long-press on `from`, then moved in steps onto `target` (`side`), lifted. */
  async touchDrag(
    touch: Touch,
    from: Locator,
    target: Locator | Point,
    side: TabSide = "centre",
  ): Promise<void> {
    const start = await touch.pointOf(from);
    // Where to go is read first: the menu the long-press opens hides the header from roles.
    const to = await this.#point(target, side);
    await touch.press(start);
    await touch.rest(LONG_PRESS_MS + 250);
    await touch.moveTo(start, to, 300, 12);
    await touch.release(to);
  }

  /**
   * The tab is as wide after `change` as before: measured to what follows it, `next` before and
   * `after` after. A following tab starts 1 px after its frame's edge (the frame's border), the
   * New tab button at it, so 1 px is allowed; a close button taking room would add 20 px.
   */
  async expectTabKeepsWidth(
    tab: Locator,
    next: Locator,
    change: () => Promise<void>,
    after: Locator,
  ): Promise<void> {
    const before = await this.#span(tab, next);
    await change();
    await expect.poll(async () => Math.abs((await this.#span(tab, after)) - before)).toBeLessThanOrEqual(1);
  }

  /**
   * How wide a tab is drawn, close button included: from its left edge to where the element after
   * it starts (the next tab, or the New tab button), rounded to 0.1 px.
   */
  async #span(tab: Locator, next: Locator): Promise<number> {
    const own = await tab.boundingBox();
    const following = await next.boundingBox();
    if (own === null || following === null) throw new Error("The tab or what follows it is not shown");
    return Math.round((following.x - own.x) * 10) / 10;
  }

  /** The tab shows whole inside its strip (scrolled into view). */
  async expectInView(tab: Locator, strip: Locator): Promise<void> {
    await expect
      .poll(async () => {
        const own = await tab.boundingBox();
        const box = await strip.boundingBox();
        if (own === null || box === null) return false;
        return own.x >= box.x - 0.5 && own.x + own.width <= box.x + box.width + 0.5;
      })
      .toBe(true);
  }

  /**
   * A strip's "All tabs" button, shown only while its tabs do not all fit: "All tabs" on a phone,
   * "All left panel tabs" and "All right panel tabs" on a desktop.
   */
  allTabsButton(name = "All tabs"): Locator {
    return this.#page.getByRole("button", { name, exact: true });
  }

  /** The All tabs menu of that name (a popup with a mouse, a sheet with a finger). */
  allTabsMenu(name = "All tabs"): Locator {
    return this.#page.getByRole("menu", { name, exact: true });
  }

  /** Chooses a tab in an open All tabs menu (`choose`: a click, or a tap with a finger). */
  async chooseInAllTabs(
    tab: string,
    menu = "All tabs",
    choose: (item: Locator) => Promise<void> = (item) => item.click(),
  ): Promise<void> {
    await choose(this.allTabsMenu(menu).getByRole("menuitem", { name: tab, exact: true }));
  }

  /** The strip's New tab button (inside the strip, after its tabs). */
  newTabButton(strip: Locator): Locator {
    return strip.getByRole("button", { name: "New tab", exact: true });
  }

  /**
   * The strip's `end` hides tabs: a fade (decorative, so by test id) lies over that end of the
   * strip's box.
   */
  async expectHiddenEnd(strip: Locator, end: "start" | "end"): Promise<void> {
    await expect
      .poll(async () => {
        const box = await strip.boundingBox();
        if (box === null) return false;
        const edge = end === "start" ? box.x : box.x + box.width;
        const fades =
          end === "start"
            ? this.#page.getByTestId("tab-strip-hidden-start")
            : this.#page.getByTestId("tab-strip-hidden-end");
        for (const fade of await fades.all()) {
          const own = await fade.boundingBox();
          const at = own === null ? Number.NaN : end === "start" ? own.x : own.x + own.width;
          if (own !== null && Math.abs(at - edge) <= 1 && Math.abs(own.y - box.y) <= box.height) return true;
        }
        return false;
      })
      .toBe(true);
  }
}
