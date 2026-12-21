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

  /** The menu lists `item` with the key chord `shortcut` as its hint. */
  async expectShortcut(title: string, item: string, shortcut: string): Promise<void> {
    await expect(this.named(title).getByRole("menuitem", { name: item, exact: true })).toHaveAttribute(
      "aria-keyshortcuts",
      shortcut,
    );
  }

  /** Closes the menu without choosing (Escape). */
  async close(title: string): Promise<void> {
    await this.named(title).press("Escape");
    await this.expectClosed(title);
  }
}

/** Roots, bookmarks and saved tab sets: a dialog in the dual layout, a phantom page in the single one. */
export class BookmarksList {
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

  /** The entries of a group ("Roots", "Bookmarks", "Saved tab sets"), in order (their names). */
  async expectGroup(group: string, names: readonly string[]): Promise<void> {
    await expect(this.#group(group).getByRole("listitem")).toHaveText([...names]);
  }

  async open(group: string, name: string): Promise<void> {
    await this.#press(this.#group(group).getByRole("button", { name, exact: true }));
  }

  /** The buttons on the row of the bookmark `name` that can be pressed (Move up, Move down, Remove). */
  bookmarkButtons(name: string): Locator {
    return this.#group("Bookmarks").getByRole("button", {
      name: new RegExp(`^(Move ${escapeRegExp(name)} (up|down)|Remove ${escapeRegExp(name)})$`),
      disabled: false,
    });
  }

  /** Presses a button of the bookmark `name`'s row. */
  async bookmarkAction(name: string, action: "Move up" | "Move down" | "Remove"): Promise<void> {
    await this.#press(this.#bookmarkButton(name, action));
  }

  /** Whether a button of the bookmark `name`'s row can be pressed. */
  async expectBookmarkAction(name: string, action: "Move up" | "Move down", enabled: boolean): Promise<void> {
    const button = this.#bookmarkButton(name, action);
    await (enabled ? expect(button).toBeEnabled() : expect(button).toBeDisabled());
  }

  #bookmarkButton(name: string, action: "Move up" | "Move down" | "Remove"): Locator {
    const label =
      action === "Remove" ? `Remove ${name}` : `Move ${name} ${action === "Move up" ? "up" : "down"}`;
    return this.#group("Bookmarks").getByRole("button", { name: label, exact: true });
  }

  #group(group: string): Locator {
    return this.#scope.getByRole("group", { name: group });
  }
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** The dialog asking for a tab set's name. */
export class TabSetDialog {
  readonly dialog: Locator;

  constructor(page: Page) {
    this.dialog = page.getByRole("dialog", { name: "Save tab set" });
  }

  async save(name: string): Promise<void> {
    await this.dialog.getByRole("textbox", { name: "Name" }).fill(name);
    await this.dialog.getByRole("button", { name: "Save" }).click();
    await expect(this.dialog).toBeHidden();
  }
}
