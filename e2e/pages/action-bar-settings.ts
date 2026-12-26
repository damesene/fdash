import { expect, type Locator, type Page } from "@playwright/test";
import { SettingsDialog } from "./settings-dialog.ts";
import type { Touch } from "./touch.ts";

/** The two lists of the "Action bar" page. */
export type ActionBarList = "While browsing" | "In selection mode";

/**
 * The "Action bar" settings page (owner decision 2026-12-20): the phone's action bar as two
 * ordered lists of commands (rows named by the command's title), a marker line between what this
 * screen shows as icons and what goes to More, a handle before each row that reorders by dragging
 * or with the keyboard like the bookmarks (owner decision 2026-12-22), and "Reset to defaults".
 */
export class ActionBarSettings {
  readonly #page: Page;
  readonly #settings: SettingsDialog;
  readonly dialog: Locator;

  constructor(page: Page) {
    this.#page = page;
    this.#settings = new SettingsDialog(page);
    this.dialog = this.#settings.page("Action bar");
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

  /**
   * The marker line sits right after `item` (the last icon this screen shows). Checked until it
   * holds: after a move the rows slide to their new places for a moment.
   */
  async expectMarkerAfter(list: ActionBarList, item: string): Promise<void> {
    await expect(this.marker(list)).toBeVisible();
    await expect(async () => {
      const [row, marker] = await Promise.all([
        this.row(list, item).boundingBox(),
        this.marker(list).boundingBox(),
      ]);
      expect(row).not.toBeNull();
      expect(marker).not.toBeNull();
      const gap = (marker?.y ?? 0) - ((row?.y ?? 0) + (row?.height ?? 0));
      expect(gap).toBeGreaterThanOrEqual(-1);
      expect(gap).toBeLessThan(12);
    }).toPass({ timeout: 5000 });
  }

  /** The handle that moves `item` ("Move <item>"). */
  handle(list: ActionBarList, item: string): Locator {
    return this.row(list, item).getByRole("button", { name: `Move ${item}`, exact: true });
  }

  /**
   * Opens the move menu of `item` with a click on its handle (owner decision 2026-12-23, WCAG 2.5.7):
   * a menu named like the handle ("Move Sort") with Move up, Move down, Move to top and Move to bottom.
   */
  async openMoveMenu(list: ActionBarList, item: string): Promise<void> {
    await this.handle(list, item).click();
    await expect(this.#page.getByRole("menu", { name: `Move ${item}`, exact: true })).toBeVisible();
  }

  /** Moves an item to the end of its list with the keyboard. */
  async moveToEnd(list: ActionBarList, item: string): Promise<void> {
    const items = await this.items(list);
    await this.moveWithKeys(list, item, "ArrowDown", items.length - 1 - items.indexOf(item));
    await expect.poll(async () => (await this.items(list)).at(-1)).toBe(item);
  }

  /** Moves an item to the top of its list with the keyboard. */
  async moveToTop(list: ActionBarList, item: string): Promise<void> {
    await this.moveWithKeys(list, item, "ArrowUp", (await this.items(list)).indexOf(item));
    await expect.poll(async () => (await this.items(list)).at(0)).toBe(item);
  }

  /**
   * Moves `item` with the keyboard: Space picks it up, `key` `times`, Space drops it. Each key
   * waits for what a screen reader hears after the one before (the list takes the next key only
   * once it measured the move), as the bookmarks' `moveWithKeys`.
   */
  async moveWithKeys(
    list: ActionBarList,
    item: string,
    key: "ArrowUp" | "ArrowDown",
    times: number,
  ): Promise<void> {
    const handle = this.handle(list, item);
    await handle.focus();
    const keyboard = this.#page.keyboard;
    await keyboard.press("Space");
    await this.expectHeard({ part: `Picked up ${item}` });
    await this.#sensorListening();
    const picked = /position (\d+) of (\d+)/.exec(await this.heard());
    const count = Number(picked?.[2] ?? 0);
    let position = Number(picked?.[1] ?? 0);
    for (let step = 0; step < times; step += 1) {
      await keyboard.press(key);
      position = Math.max(1, Math.min(count, position + (key === "ArrowUp" ? -1 : 1)));
      await this.expectHeard(`${item} moved to position ${position} of ${count}.`);
    }
    await keyboard.press("Space");
    await this.expectHeard({ part: `${item} dropped at position` });
  }

  /** Picks `item` up with Space, moves it with `key` and cancels with Escape. */
  async cancelMove(list: ActionBarList, item: string, key: "ArrowUp" | "ArrowDown"): Promise<void> {
    await this.handle(list, item).focus();
    const keyboard = this.#page.keyboard;
    await keyboard.press("Space");
    await this.expectHeard({ part: `Picked up ${item}` });
    await this.#sensorListening();
    await keyboard.press(key);
    await this.expectHeard({ part: `${item} moved to position` });
    await keyboard.press("Escape");
    await this.expectHeard({ part: `Moving ${item} cancelled` });
  }

  /**
   * Lets the page run its zero-delay timers: the list listens for arrow keys from one, queued by
   * the Space that picked the item up (see `BookmarkRows` in `bookmarks-places.ts`).
   */
  async #sensorListening(): Promise<void> {
    await this.#page.clock.runFor(0);
  }

  /** What a screen reader last heard about a move (the list's live region, a `status`). */
  async heard(): Promise<string> {
    const said = await this.#page.getByRole("status").allTextContents();
    return said.find((text) => / of \d+\.$/.test(text)) ?? "";
  }

  /** A screen reader last heard `text` (or text containing `part`) about a move. */
  async expectHeard(text: string | { readonly part: string }): Promise<void> {
    if (typeof text === "string") await expect.poll(() => this.heard()).toBe(text);
    else await expect.poll(() => this.heard()).toContain(text.part);
  }

  /**
   * Scrolls the dialog so a row is in its middle: a drag held near the dialog's top or bottom edge
   * scrolls it on purpose, which a drag between two visible rows must not trigger.
   */
  async #centre(list: ActionBarList, item: string): Promise<void> {
    await this.row(list, item).evaluate((row: { scrollIntoView(options: { block: string }): void }) =>
      row.scrollIntoView({ block: "center" }),
    );
  }

  /** The end of a drag of `item` onto `onto`: past the target row's middle, so it gives way. */
  async #dragPoints(
    list: ActionBarList,
    item: string,
    onto: string,
  ): Promise<{ readonly from: { x: number; y: number }; readonly to: { x: number; y: number } }> {
    await this.#centre(list, item);
    const from = await centre(this.handle(list, item));
    const target = await centre(this.handle(list, onto));
    return { from, to: { x: from.x, y: target.y + (target.y > from.y ? 6 : -6) } };
  }

  /** Drags an item by its handle with a finger and drops it on another item's place. */
  async dragWithFinger(touch: Touch, list: ActionBarList, item: string, onto: string): Promise<void> {
    const { from, to } = await this.#dragPoints(list, item, onto);
    await touch.press(from);
    await touch.moveTo(from, to, 400, 16);
    await touch.release(to);
  }

  /** Drags an item by its handle with the mouse and drops it on another item's place. */
  async dragWithMouse(list: ActionBarList, item: string, onto: string): Promise<void> {
    const { from, to } = await this.#dragPoints(list, item, onto);
    const mouse = this.#page.mouse;
    await mouse.move(from.x, from.y);
    await mouse.down();
    await mouse.move(to.x, to.y, { steps: 16 });
    await mouse.up();
  }

  /** The plugin commands offered under a list ("Plugin commands you can add"). */
  #offers(list: ActionBarList): Locator {
    return this.dialog
      .getByRole("region", { name: list, exact: true })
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

  async reset(): Promise<void> {
    await this.dialog.getByRole("button", { name: /^(Reset to defaults|Same as Everywhere)$/ }).click();
  }

  /** The changes are stored; the page stays. */
  async save(): Promise<void> {
    await this.#settings.expectSaved();
  }
}

async function centre(locator: Locator): Promise<{ x: number; y: number }> {
  const box = await locator.boundingBox();
  if (box === null) throw new Error("The element has no box");
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}
