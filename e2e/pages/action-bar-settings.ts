import { expect, type Locator, type Page } from "@playwright/test";
import type { Touch } from "./touch.ts";

/** The two lists of the "Action bar" page. */
export type ActionBarList = "While browsing" | "In selection mode";

/**
 * The "Action bar" settings page (owner decision 2026-12-20): the phone's action bar as two
 * ordered lists of commands (rows named by the command's title), a marker line between what this
 * screen shows as icons and what goes to More, Move up and Move down per row, a drag grip, "Reset
 * to defaults" and Save.
 */
export class ActionBarSettings {
  readonly #page: Page;
  readonly dialog: Locator;

  constructor(page: Page) {
    this.#page = page;
    this.dialog = page.getByRole("dialog", { name: "Action bar" });
  }

  list(name: ActionBarList): Locator {
    return this.dialog.getByRole("list", { name, exact: true });
  }

  row(list: ActionBarList, item: string): Locator {
    return this.list(list).getByRole("listitem", { name: item, exact: true });
  }

  /** The rows' names in order. */
  async items(list: ActionBarList): Promise<string[]> {
    const names = await this.list(list)
      .getByRole("listitem")
      .evaluateAll((elements: { getAttribute(name: string): string | null }[]) =>
        elements.map((element) => element.getAttribute("aria-label") ?? ""),
      );
    return names;
  }

  /** The marker line ("Shown as icons on this screen" above, "In More" below). */
  marker(list: ActionBarList): Locator {
    return this.list(list).getByRole("separator");
  }

  /** The marker line sits right after `item` (the last icon this screen shows). */
  async expectMarkerAfter(list: ActionBarList, item: string): Promise<void> {
    await expect(this.marker(list)).toBeVisible();
    const [row, marker] = await Promise.all([
      this.row(list, item).boundingBox(),
      this.marker(list).boundingBox(),
    ]);
    expect(row).not.toBeNull();
    expect(marker).not.toBeNull();
    expect((marker?.y ?? 0) - ((row?.y ?? 0) + (row?.height ?? 0))).toBeGreaterThanOrEqual(-1);
    expect((marker?.y ?? 0) - ((row?.y ?? 0) + (row?.height ?? 0))).toBeLessThan(12);
  }

  /** Moves an item down with its Move down button until it is the last one. */
  async moveToEnd(list: ActionBarList, item: string): Promise<void> {
    const down = this.row(list, item).getByRole("button", { name: `Move ${item} down`, exact: true });
    while (await down.isEnabled()) await down.click();
    expect((await this.items(list)).at(-1)).toBe(item);
  }

  /**
   * Scrolls the dialog so a row is in its middle: a drag held near the dialog's top or bottom edge
   * scrolls it on purpose (M4-12), which a drag between two visible rows must not trigger.
   */
  async #centre(list: ActionBarList, item: string): Promise<void> {
    await this.row(list, item).evaluate((row: { scrollIntoView(options: { block: string }): void }) =>
      row.scrollIntoView({ block: "center" }),
    );
  }

  /** Drags an item by its grip with a finger and drops it on another item's place. */
  async dragWithFinger(touch: Touch, list: ActionBarList, item: string, onto: string): Promise<void> {
    await this.#centre(list, item);
    const grip = this.row(list, item).getByTestId("reorder-grip");
    const from = await touch.pointOf(grip);
    // Measured without scrolling, so the grip stays where the finger goes down.
    const target = await this.row(list, onto).boundingBox();
    if (target === null) throw new Error("The target row has no box");
    const to = { x: target.x + target.width * 0.1, y: target.y + target.height * 0.8 };
    await touch.press(from);
    await touch.moveTo(from, to, 300, 12);
    await touch.release(to);
  }

  /** Drags an item by its grip with the mouse and drops it on another item's place. */
  async dragWithMouse(list: ActionBarList, item: string, onto: string): Promise<void> {
    await this.#centre(list, item);
    const grip = await this.row(list, item).getByTestId("reorder-grip").boundingBox();
    const target = await this.row(list, onto).boundingBox();
    if (grip === null || target === null) throw new Error("The rows have no box to drag");
    await this.#page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
    await this.#page.mouse.down();
    await this.#page.mouse.move(target.x + 10, target.y + target.height * 0.2, { steps: 8 });
    await this.#page.mouse.up();
  }

  /** The plugin commands offered under a list ("Plugin commands you can add"). */
  #offers(list: ActionBarList): Locator {
    return this.dialog
      .getByRole("group", { name: list, exact: true })
      .getByRole("list", { name: "Plugin commands you can add", exact: true });
  }

  /** Adds a plugin command to a list (it lands at the end) with its Add button. */
  async addPluginCommand(list: ActionBarList, item: string): Promise<void> {
    await this.#offers(list)
      .getByRole("button", { name: `Add ${item}`, exact: true })
      .click();
    await expect(this.row(list, item)).toBeVisible();
    expect((await this.items(list)).at(-1)).toBe(item);
  }

  /** The row's icon carries the plugin badge (a plugin's command, ADR-0026). */
  async expectPluginBadge(list: ActionBarList, item: string): Promise<void> {
    await expect(this.row(list, item).getByTestId("plugin-badge")).toBeVisible();
  }

  /** Moves an item up with its Move up button until it is the first one. */
  async moveToTop(list: ActionBarList, item: string): Promise<void> {
    const up = this.row(list, item).getByRole("button", { name: `Move ${item} up`, exact: true });
    while (await up.isEnabled()) await up.click();
    expect((await this.items(list)).at(0)).toBe(item);
  }

  async reset(): Promise<void> {
    await this.dialog.getByRole("button", { name: "Reset to defaults", exact: true }).click();
  }

  async save(): Promise<void> {
    await this.dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(this.dialog).toBeHidden();
  }
}
