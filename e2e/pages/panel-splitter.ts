import { expect, type Locator, type Page } from "@playwright/test";
import { pointOn } from "./mouse.ts";

/**
 * The splitter between the two panels of the dual layout (owner decision 2026-12-20): a
 * `separator` named "Panel width" whose value is the left panel's share in percent.
 */
export class PanelSplitter {
  readonly #page: Page;
  readonly splitter: Locator;
  readonly #left: Locator;
  readonly #right: Locator;

  constructor(page: Page) {
    this.#page = page;
    this.splitter = page.getByRole("separator", { name: "Panel width" });
    this.#left = page.getByRole("region", { name: "Left panel" });
    this.#right = page.getByRole("region", { name: "Right panel" });
  }

  /** The panels' widths in CSS pixels. */
  async widths(): Promise<{ readonly left: number; readonly right: number }> {
    const left = await this.#left.boundingBox();
    const right = await this.#right.boundingBox();
    if (left === null || right === null) throw new Error("The panels are not on screen");
    return { left: left.width, right: right.width };
  }

  /** The left panel's share in percent (`aria-valuenow`). */
  async expectValue(percent: number): Promise<void> {
    await expect(this.splitter).toHaveAttribute("aria-valuenow", String(percent));
  }

  /** Drags the splitter by `dx` pixels; `whileHeld` runs before the button is released. */
  async dragBy(dx: number, whileHeld?: () => Promise<void>): Promise<void> {
    const start = await pointOn(this.splitter);
    const mouse = this.#page.mouse;
    await mouse.move(start.x, start.y);
    await mouse.down();
    await mouse.move(start.x + dx, start.y, { steps: 8 });
    await whileHeld?.();
    await mouse.up();
  }

  /** The ratio tip shown while dragging ("60 : 40"). */
  async expectTip(text: string | RegExp): Promise<void> {
    await expect(this.splitter).toHaveText(text);
  }

  async hover(): Promise<void> {
    await this.splitter.hover();
  }

  async doubleClick(): Promise<void> {
    await this.splitter.dblclick();
  }

  async press(key: "ArrowLeft" | "ArrowRight" | "Home" | "End" | "Enter"): Promise<void> {
    await this.splitter.press(key);
  }
}
