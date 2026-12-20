import { expect, type Locator, type Page } from "@playwright/test";

/**
 * A drag with the left mouse button in progress (owner decision 2026-12-20, Total Commander
 * style): move over targets, hold or release Shift, press Escape, drop. The drag image at the
 * pointer is an image named by what a drop would do ("Copy 2 items", "Move 1 item", "Cannot drop
 * here"); the framed target row is checked on the list (`FileRows.expectDropTargetRow`).
 */
export class MouseDrag {
  readonly #page: Page;

  constructor(page: Page) {
    this.#page = page;
  }

  /** Presses the mouse on `row` and moves a little, as a hand starts a drag. */
  static async start(page: Page, row: Locator): Promise<MouseDrag> {
    const from = await row.boundingBox();
    if (from === null) throw new Error("Nothing to drag from");
    const x = from.x + from.width / 3;
    const y = from.y + from.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 10, y + 10, { steps: 4 });
    return new MouseDrag(page);
  }

  /** Moves the pointer to the middle of `target` in steps. */
  async over(target: Locator): Promise<void> {
    const to = await target.boundingBox();
    if (to === null) throw new Error("Nothing to drag to");
    await this.#page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 12 });
  }

  /** Holds Shift (a move) or releases it (a copy); the pointer wiggles so the image follows. */
  async shift(down: boolean): Promise<void> {
    if (down) await this.#page.keyboard.down("Shift");
    else await this.#page.keyboard.up("Shift");
  }

  async press(key: string): Promise<void> {
    await this.#page.keyboard.press(key);
  }

  async drop(): Promise<void> {
    await this.#page.mouse.up();
    await this.#page.keyboard.up("Shift");
  }

  /** The drag image, named by what a drop at the pointer would do. */
  image(name: string | RegExp): Locator {
    return this.#page.getByRole("img", { name, exact: typeof name === "string" });
  }

  async expectImage(name: string): Promise<void> {
    await expect(this.image(name)).toBeVisible();
  }
}
