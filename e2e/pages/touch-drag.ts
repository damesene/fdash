import { expect, type Locator, type Page } from "@playwright/test";
import {
  MIN_TOUCH_TARGET_PX,
  SPRING_LOAD_MS,
} from "../../packages/web-core/src/gestures/gesture-constants.ts";
import type { SingleLayout } from "./single-layout.ts";

/** What the drop menu offers. */
type DropChoice = "Copy here" | "Move here" | "Cancel";

/**
 * Drag and drop with a finger in the single layout (owner decision 2026-12-21): a long-press on a
 * selected row starts the drag in the shown list; folder rows are targets, a tab of the strip
 * takes a drop on its folder and, held, switches to that tab; the drop menu at the drop point asks
 * "Copy here", "Move here" or "Cancel" unless the device setting "Drop on touch" says always.
 */
export class TouchDrag {
  readonly #page: Page;
  readonly #single: SingleLayout;

  constructor(page: Page, single: SingleLayout) {
    this.#page = page;
    this.#single = single;
  }

  /** The menu after a drop ("Copy or move 1 item"). */
  get menu(): Locator {
    return this.#page.getByRole("menu", { name: /^Copy or move \d+ items?$/ });
  }

  /**
   * The drag image at the finger, named by what a drop there does ("Copy 1 item", "Cannot drop
   * here", or "Drop 1 item, then choose copy or move" when the menu will ask).
   */
  badge(name: string | RegExp): Locator {
    return this.#page.getByRole("img", { name });
  }

  /**
   * The drag image `name` sits right of the finger resting on the row `target`, clear of a
   * fingertip (owner 2026-12-21: the finger covered it), and level with it.
   */
  async expectBadgeBesideFinger(name: string | RegExp, target: Locator): Promise<void> {
    const row = await target.boundingBox();
    const badge = await this.badge(name).boundingBox();
    if (row === null || badge === null) throw new Error("The row or the drag image is not shown");
    const finger = { x: row.x + row.width / 2, y: row.y + row.height / 2 };
    expect(badge.x).toBeGreaterThanOrEqual(finger.x + MIN_TOUCH_TARGET_PX / 2);
    expect(badge.y).toBeLessThan(finger.y);
    expect(badge.y + badge.height).toBeGreaterThan(finger.y);
  }

  /**
   * Drags the selection by its row `name` onto the row `target` of the shown list and lets go.
   * `whileOver` runs while the finger rests there, before it lifts.
   */
  async toRow(name: string, target: string, whileOver?: () => Promise<void>): Promise<void> {
    await this.#single.touch.dragThrough(
      this.#single.row(name),
      [{ target: () => this.#single.row(target), holdMs: 150 }],
      whileOver,
    );
  }

  /** Drags the selection by its row `name` onto the tab `tab` of the strip and lets go at once. */
  async toTab(name: string, tab: string): Promise<void> {
    await this.#single.touch.dragThrough(this.#single.row(name), [
      { target: () => this.#single.tab(tab), holdMs: 100 },
    ]);
  }

  /**
   * Drags the selection by its row `name` onto the tab `tab`, rests there until the tab opens, then
   * onto the row `target` of that tab's list and lets go. `whileOver` runs while the finger rests
   * on the row.
   */
  async viaTab(name: string, tab: string, target: string, whileOver?: () => Promise<void>): Promise<void> {
    await this.#single.touch.dragThrough(
      this.#single.row(name),
      [
        { target: () => this.#single.tab(tab), holdMs: SPRING_LOAD_MS + 400 },
        { target: () => this.#single.row(target), holdMs: 150 },
      ],
      whileOver,
    );
  }

  async expectMenu(choices: readonly DropChoice[], preferred: DropChoice): Promise<void> {
    await expect(this.menu).toBeVisible();
    await expect(this.menu.getByRole("menuitem")).toHaveText([...choices]);
    await expect(this.menu.getByRole("menuitem", { name: preferred, exact: true })).toBeFocused();
  }

  async expectNoMenu(): Promise<void> {
    await expect(this.menu).toBeHidden();
  }

  /** Taps a choice of the drop menu. */
  async choose(choice: DropChoice): Promise<void> {
    await this.#single.touch.tap(this.menu.getByRole("menuitem", { name: choice, exact: true }));
    await expect(this.menu).toBeHidden();
  }

  async expectDisabled(choice: DropChoice): Promise<void> {
    await expect(this.menu.getByRole("menuitem", { name: choice, exact: true })).toBeDisabled();
  }

  /** Back closes the drop menu: nothing is copied or moved. */
  async dismiss(): Promise<void> {
    await this.#page.goBack();
    await expect(this.menu).toBeHidden();
  }
}
