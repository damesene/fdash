import { expect, type Locator, type Page } from "@playwright/test";
import type { SettingsCategory, SettingsDialog } from "./settings-dialog.ts";

/** An element as the functions that run in the page see it (the e2e code has no DOM types). */
interface Box {
  readonly children: ArrayLike<Box>;
  readonly scrollWidth: number;
  readonly clientWidth: number;
  readonly clientHeight: number;
  readonly scrollHeight: number;
  readonly tagName: string;
  readonly ownerDocument: {
    readonly defaultView: { getComputedStyle(element: Box): { readonly overflowY: string } } | null;
  };
  scrollTop: number;
}

/** The settings used with a finger alone: taps, scrolling, and what has to fit a phone in both directions. */
export class SettingsByFinger {
  readonly #page: Page;
  readonly #settings: SettingsDialog;

  constructor(page: Page, settings: SettingsDialog) {
    this.#page = page;
    this.#settings = settings;
  }

  /** Taps a category in the list. */
  async openCategory(name: SettingsCategory): Promise<void> {
    await this.#list.getByRole("button", { name: new RegExp(`^${name}`) }).tap();
    await expect(this.#settings.page(name)).toBeVisible();
  }

  /** The list of categories has the window to itself. */
  async expectList(): Promise<void> {
    await expect(this.#list).toBeVisible();
    await expect(this.#settings.dialog.getByRole("button", { name: "Back to the list" })).toHaveCount(0);
  }

  get #list(): Locator {
    return this.#settings.dialog.getByRole("navigation", { name: "Categories" });
  }

  #row(name: string): Locator {
    return this.#settings.dialog.getByRole("region", { name, exact: true });
  }

  #switch(name: string): Locator {
    return this.#settings.dialog.getByRole("switch", { name, exact: true });
  }

  /** Taps `outside` px above the drawn switch of a row, where its target still is. */
  async tapAboveSwitch(name: string, outside: number): Promise<void> {
    const box = await this.#boxOf(this.#switch(name));
    await this.#page.touchscreen.tap(box.x + box.width / 2, box.y - outside);
  }

  async expectSwitch(name: string, on: boolean): Promise<void> {
    await expect(this.#switch(name)).toBeChecked({ checked: on });
  }

  /** Taps the texts of a plugin's row at a part of its width, which opens the plugin's page. */
  async tapTexts(name: string, part: number): Promise<void> {
    await this.#switch(name).scrollIntoViewIfNeeded();
    const [row, button] = await Promise.all([this.#boxOf(this.#row(name)), this.#boxOf(this.#switch(name))]);
    await this.#page.touchscreen.tap(row.x + (button.x - row.x) * part, row.y + row.height * 0.75);
    await expect(this.#settings.page(name)).toBeVisible();
  }

  /** Taps a field, so the on-screen keyboard would come. */
  async tapField(label: string): Promise<void> {
    await this.#settings.dialog.getByLabel(label, { exact: true }).tap();
  }

  /** The field lies whole in the window that the keyboard left, and nothing covers it. */
  async expectFieldInView(label: string): Promise<void> {
    const field = this.#settings.dialog.getByLabel(label, { exact: true });
    await field.scrollIntoViewIfNeeded();
    await expect(field).toBeInViewport({ ratio: 1 });
    await expect(this.#settings.dialog.getByTestId("settings-status")).toBeInViewport({ ratio: 1 });
  }

  /** Nothing in the settings is wider than its place, so nothing scrolls sideways. */
  async expectFitsWidth(): Promise<void> {
    const box = await this.#boxOf(this.#settings.dialog);
    expect(box.width).toBeLessThanOrEqual(this.#page.viewportSize()?.width ?? 0);
    expect(
      await this.#settings.dialog.evaluate((dialog: Box) => {
        const wide: string[] = [];
        const queue: Box[] = [dialog];
        for (let element = queue.shift(); element !== undefined; element = queue.shift()) {
          const overflow = element.ownerDocument.defaultView?.getComputedStyle(element).overflowY;
          const scrolls = overflow === "auto" || overflow === "scroll" || element === dialog;
          if (scrolls && element.scrollWidth > element.clientWidth)
            wide.push(`${element.tagName} ${element.scrollWidth} > ${element.clientWidth}`);
          queue.push(...Array.from(element.children));
        }
        return wide;
      }),
    ).toEqual([]);
  }

  /** Scrolls the page of the settings to its end and says how far that is. */
  async scrollToEnd(): Promise<number> {
    const end = await this.#settings.dialog.evaluate(scrollPage, true);
    expect(end, "the page scrolls").toBeGreaterThan(0);
    return end;
  }

  async expectScrolledTo(top: number): Promise<void> {
    await expect.poll(() => this.#settings.dialog.evaluate(scrollPage, false)).toBeCloseTo(top, -1);
  }

  async #boxOf(element: Locator) {
    const box = await element.boundingBox();
    if (box === null) throw new Error("The element is not shown");
    return box;
  }
}

/** Runs in the page: how far the page of the settings is scrolled, after going to its end when `toEnd`. */
function scrollPage(dialog: Box, toEnd: boolean): number {
  const queue: Box[] = Array.from(dialog.children);
  for (let element = queue.shift(); element !== undefined; element = queue.shift()) {
    const overflow = element.ownerDocument.defaultView?.getComputedStyle(element).overflowY;
    if ((overflow === "auto" || overflow === "scroll") && element.tagName !== "NAV") {
      if (toEnd) element.scrollTop = element.scrollHeight;
      return Math.round(element.scrollTop);
    }
    queue.push(...Array.from(element.children));
  }
  return 0;
}
