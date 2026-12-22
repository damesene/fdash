import { expect, type Locator, type Page } from "@playwright/test";
import type { PlacesList } from "./menus.ts";

/**
 * The menu of the saved tab sets (the tab sets module, owner decision 2026-12-22): "Tab sets…" in
 * the tab menu opens it (a popup with a mouse, a bottom sheet on a phone). A press on a set opens
 * it in place of the unlocked tabs; the "+" at the end of its row, "Add <name> to tabs", adds its
 * tabs. The places view lists the sets with the same rows.
 */
export class TabSetsMenu {
  readonly menu: Locator;
  readonly #sheet: Locator;
  readonly #press: (target: Locator) => Promise<void>;

  /** `press` presses an item: a click by default, a real tap on a phone. */
  constructor(page: Page, press: (target: Locator) => Promise<void> = (target) => target.click()) {
    this.menu = page.getByRole("menu", { name: "Tab sets", exact: true });
    this.#sheet = page.getByRole("dialog", { name: "Tab sets", exact: true });
    this.#press = press;
  }

  async expectOpen(): Promise<void> {
    await expect(this.menu).toBeVisible();
  }

  /** On a phone the menu is a bottom sheet (a dialog holding it). */
  async expectSheet(): Promise<void> {
    await expect(this.#sheet).toBeVisible();
  }

  /** The names of the menu's items in order: each set, then its "Add <name> to tabs". */
  async expectItems(items: readonly string[]): Promise<void> {
    await expect
      .poll(() =>
        this.menu
          .getByRole("menuitem")
          .evaluateAll((elements: { getAttribute(name: string): string | null }[]) =>
            elements.map((element) => element.getAttribute("aria-label")),
          ),
      )
      .toEqual([...items]);
  }

  /** Opens a set in place of the unlocked tabs. */
  async open(name: string): Promise<void> {
    await this.#press(this.menu.getByRole("menuitem", { name, exact: true }));
    await expect(this.menu).toBeHidden();
  }

  /** Adds a set's tabs with the "+" at the end of its row. */
  async add(name: string): Promise<void> {
    await this.#press(this.menu.getByRole("menuitem", { name: `Add ${name} to tabs`, exact: true }));
    await expect(this.menu).toBeHidden();
  }
}

/** Adds a set's tabs with the "+" at the end of its row in the places view. */
export async function addFromPlaces(places: PlacesList, name: string): Promise<void> {
  await places.press(
    places.group("Saved tab sets").getByRole("button", { name: `Add ${name} to tabs`, exact: true }),
  );
}
