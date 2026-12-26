import { expect, type Locator, type Page } from "@playwright/test";

/** A box on the page in CSS pixels. */
interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * Menus of commands (ui-kit `Menu`): a bottom sheet on a phone, a dropdown at the pressed button with
 * a mouse. Each holds a `menu` named by its title with `menuitem`s: the tab menu ("Tab <folder>"),
 * the path menu ("Path"), and the action bar's "More actions", "Sort" and "Selection".
 */
export class CommandMenus {
  readonly #page: Page;

  constructor(page: Page) {
    this.#page = page;
  }

  named(title: string): Locator {
    return this.#page.getByRole("menu", { name: title, exact: true });
  }

  async expectOpen(title: string): Promise<void> {
    await expect(this.named(title)).toBeVisible();
  }

  /** Where the open menu is. */
  async placeOf(title: string): Promise<Box> {
    await this.expectOpen(title);
    const box = await this.named(title).boundingBox();
    if (box === null) throw new Error(`The menu ${title} is not shown`);
    return box;
  }

  async expectClosed(title: string): Promise<void> {
    await expect(this.named(title)).toBeHidden();
  }

  /** The menu's commands. */
  items(title: string): Locator {
    return this.named(title).getByRole("menuitem");
  }

  /** The names of the menu's commands, in order (shortcut hints are not part of a name). */
  async expectItems(title: string, items: readonly string[]): Promise<void> {
    await expect
      .poll(() =>
        this.items(title).evaluateAll((elements: { getAttribute(name: string): string | null }[]) =>
          elements.map((element) => element.getAttribute("aria-label")),
        ),
      )
      .toEqual([...items]);
  }

  /** The menu starts with `items` (the core's entries; feature modules may add more after them). */
  async expectFirstItems(title: string, items: readonly string[]): Promise<void> {
    await expect
      .poll(async () =>
        (
          await this.items(title).evaluateAll((elements: { getAttribute(name: string): string | null }[]) =>
            elements.map((element) => element.getAttribute("aria-label")),
          )
        ).slice(0, items.length),
      )
      .toEqual([...items]);
  }

  /** A command the menu lists but that cannot run now. */
  async expectDisabled(title: string, item: string): Promise<void> {
    await expect(this.named(title).getByRole("menuitem", { name: item, exact: true })).toBeDisabled();
  }

  /** Every item of the menu draws an icon before its label (the icon is decorative, `aria-hidden`). */
  async expectIcons(title: string): Promise<void> {
    const items = this.items(title);
    await expect(items).not.toHaveCount(0);
    const count = await items.count();
    await expect(this.named(title).getByTestId("menu-item-icon")).toHaveCount(count);
    for (const item of await items.all()) {
      const icon = item.getByTestId("menu-item-icon");
      await expect(icon).toBeVisible();
      await expect(icon).toHaveAttribute("aria-hidden", "true");
      const [iconBox, itemBox] = await Promise.all([icon.boundingBox(), item.boundingBox()]);
      // Before the label: in the item's first third.
      expect((iconBox?.x ?? 0) - (itemBox?.x ?? 0)).toBeLessThan((itemBox?.width ?? 0) / 3);
    }
  }

  /** The open menu's last commands, in order (More ends with the plugins' commands). */
  async expectLastItems(title: string, items: readonly string[]): Promise<void> {
    await expect
      .poll(async () =>
        (
          await this.items(title).evaluateAll((elements: { getAttribute(name: string): string | null }[]) =>
            elements.map((element) => element.getAttribute("aria-label")),
          )
        ).slice(-items.length),
      )
      .toEqual([...items]);
  }

  /** A command the open menu lists. */
  async expectItem(title: string, item: string): Promise<void> {
    await expect(this.named(title).getByRole("menuitem", { name: item, exact: true })).toBeVisible();
  }

  /**
   * Whether the item's icon carries the plugin badge (a plugin's command, ADR-0026). The badge is
   * decorative and has no role, so it is found by its registered test id.
   */
  async expectPluginBadge(title: string, item: string, badged: boolean): Promise<void> {
    const badge = this.named(title)
      .getByRole("menuitem", { name: item, exact: true })
      .getByTestId("plugin-badge");
    if (badged) {
      await expect(badge).toBeVisible();
      await expect(badge).toHaveAttribute("aria-hidden", "true");
    } else {
      await expect(badge).toHaveCount(0);
    }
  }

  /** A command the open menu does not list. */
  async expectNoItem(title: string, item: string): Promise<void> {
    await expect(this.named(title)).toBeVisible();
    await expect(this.named(title).getByRole("menuitem", { name: item, exact: true })).toHaveCount(0);
  }

  async choose(title: string, item: string): Promise<void> {
    await this.named(title).getByRole("menuitem", { name: item, exact: true }).click();
  }

  /**
   * The menu is a popup whose top left corner is at `point` (the pointer), not a centred dialog
   * (within a few pixels of the popup's border and padding, or moved in from a window edge).
   */
  async expectAt(title: string, point: { readonly x: number; readonly y: number }): Promise<void> {
    const box = await this.named(title).boundingBox();
    expect(box).not.toBeNull();
    expect(Math.abs((box?.x ?? 0) - point.x)).toBeLessThan(16);
    expect(Math.abs((box?.y ?? 0) - point.y)).toBeLessThan(16);
  }

  /**
   * The menu opened just below the box `at` (of a row or a button, measured before the menu
   * opened: a modal menu hides the page behind it from role queries), at its left edge.
   */
  async expectBelow(title: string, at: Box): Promise<void> {
    const menu = await this.named(title).boundingBox();
    expect(menu).not.toBeNull();
    expect(Math.abs((menu?.y ?? 0) - (at.y + at.height))).toBeLessThan(16);
    expect(Math.abs((menu?.x ?? 0) - at.x)).toBeLessThan(16);
  }

  /**
   * The menu lies sideways inside `region` (a panel, measured before the menu opened): an anchored
   * menu stays in its panel when it fits (owner decision 2026-12-22).
   */
  async expectInside(title: string, region: Box): Promise<void> {
    const menu = await this.named(title).boundingBox();
    if (menu === null) throw new Error(`The menu ${title} is not shown`);
    expect(menu.x).toBeGreaterThanOrEqual(region.x - 0.5);
    expect(menu.x + menu.width).toBeLessThanOrEqual(region.x + region.width + 0.5);
  }

  /** The menu lists `item` with the key chord `shortcut` as its hint. */
  async expectShortcut(title: string, item: string, shortcut: string): Promise<void> {
    await expect(this.named(title).getByRole("menuitem", { name: item, exact: true })).toHaveAttribute(
      "aria-keyshortcuts",
      shortcut,
    );
  }

  /**
   * The menu's entries in order: item names, `---` for a separator line (the plugins' commands
   * start after the core's).
   */
  async expectEntries(title: string, entries: readonly string[]): Promise<void> {
    const menu = this.named(title);
    await expect
      .poll(() =>
        menu
          .getByRole("menuitem")
          .or(menu.getByRole("separator"))
          .evaluateAll((elements: { getAttribute(name: string): string | null }[]) =>
            elements.map((element) => element.getAttribute("aria-label") ?? "---"),
          ),
      )
      .toEqual([...entries]);
  }

  /** The menu lists `category` as an item that opens a submenu (a command category). */
  async expectSubmenu(title: string, category: string): Promise<void> {
    const item = this.named(title).getByRole("menuitem", { name: category, exact: true });
    await expect(item).toBeVisible();
    await expect(item).toHaveAttribute("aria-haspopup", "menu");
  }

  /**
   * Opens the submenu `category` of the menu `title`: with the mouse over it or Right Arrow on it
   * (a flyout beside the item), or with a tap (the phone's sheet drills into it). It then is a menu
   * named `category`.
   */
  async openSubmenu(title: string, category: string, how: "hover" | "keyboard" | "tap"): Promise<void> {
    const item = this.named(title).getByRole("menuitem", { name: category, exact: true });
    if (how === "hover") await item.hover();
    else if (how === "tap") await item.tap();
    else {
      await item.focus();
      await item.press("ArrowRight");
    }
    await this.expectOpen(category);
  }

  /** Focuses `item` of the flyout `category` and closes the flyout with Left Arrow. */
  async closeSubmenuWithLeftArrow(category: string, item: string): Promise<void> {
    const focused = this.named(category).getByRole("menuitem", { name: item, exact: true });
    await focused.focus();
    await focused.press("ArrowLeft");
    await this.expectClosed(category);
  }

  /** Opens the submenu `category` (hovered, or tapped on a phone) and runs its `item`. */
  async chooseIn(
    title: string,
    category: string,
    item: string,
    how: "hover" | "tap" = "hover",
  ): Promise<void> {
    await this.openSubmenu(title, category, how);
    await this.choose(category, item);
  }

  /**
   * Runs the plugin command `item` wherever the menu `title` lists it: in the menu itself, or in
   * one of its submenus (a command group a feature module may put it in), opened with the mouse
   * over it or a tap. Specs that only run a plugin command stay independent of the grouping.
   */
  async choosePluginCommand(title: string, item: string, how: "hover" | "tap" = "hover"): Promise<void> {
    await this.expectOpen(title);
    const menu = this.named(title);
    if ((await menu.getByRole("menuitem", { name: item, exact: true }).count()) > 0) {
      await this.choose(title, item);
      return;
    }
    const names = await menu
      .getByRole("menuitem")
      .evaluateAll((elements: { getAttribute(name: string): string | null }[]) =>
        elements
          .filter((element) => element.getAttribute("aria-haspopup") === "menu")
          .map((element) => element.getAttribute("aria-label") ?? ""),
      );
    for (const group of names) {
      await this.openSubmenu(title, group, how);
      const items = await this.named(group)
        .getByRole("menuitem")
        .evaluateAll((elements: { getAttribute(name: string): string | null }[]) =>
          elements.map((element) => element.getAttribute("aria-label") ?? ""),
        );
      if (items.includes(item)) {
        await this.choose(group, item);
        return;
      }
      if (how === "tap") {
        await this.backRow(group).tap();
        await this.expectClosed(group);
      } else await this.closeSubmenuWithLeftArrow(group, items[0] ?? "");
    }
    throw new Error(`The menu "${title}" lists no "${item}"`);
  }

  /**
   * The submenu `title` is a flyout beside its parent menu (left or right of it, overlapping its
   * top and bottom range) and inside the window.
   */
  async expectBeside(title: string, parent: string): Promise<void> {
    const [box, parentBox] = await Promise.all([
      this.named(title).boundingBox(),
      this.named(parent).boundingBox(),
    ]);
    const viewport = this.#page.viewportSize();
    if (box === null || parentBox === null || viewport === null) throw new Error("Menus not laid out");
    const right = Math.abs(box.x - (parentBox.x + parentBox.width)) < 24;
    const left = Math.abs(box.x + box.width - parentBox.x) < 24;
    expect(right || left).toBe(true);
    expect(box.y).toBeLessThan(parentBox.y + parentBox.height);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
    expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
  }

  /** The back row at the top of a submenu the phone's sheet drilled into ("‹ <category>"). */
  backRow(category: string): Locator {
    return this.#page.getByRole("button", { name: `Back from ${category}`, exact: true });
  }

  /** Closes the menu without choosing (Escape). */
  async close(title: string): Promise<void> {
    await this.named(title).press("Escape");
    await this.expectClosed(title);
  }
}

/**
 * The places view: roots and what modules add (bookmarks, saved tab sets); a dialog in the dual
 * layout, a phantom page in the single one.
 */
export class PlacesList {
  readonly #scope: Locator;
  readonly #press: (target: Locator) => Promise<void>;

  /** `press` presses a button: a click by default, a real tap on a phone. */
  constructor(scope: Locator, press: (target: Locator) => Promise<void> = (target) => target.click()) {
    this.#scope = scope;
    this.#press = press;
  }

  get scope(): Locator {
    return this.#scope;
  }

  /** Presses a button inside the view. */
  async press(target: Locator): Promise<void> {
    await this.#press(target);
  }

  /** The entries of a group ("Roots" or a module's, such as "Bookmarks"), in order (their names). */
  async expectGroup(group: string, names: readonly string[]): Promise<void> {
    await expect(this.group(group).getByRole("listitem")).toHaveText([...names]);
  }

  async open(group: string, name: string): Promise<void> {
    await this.#press(this.group(group).getByRole("button", { name, exact: true }));
  }

  group(group: string): Locator {
    return this.#scope.getByRole("group", { name: group });
  }
}
