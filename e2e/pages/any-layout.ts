import { expect, type Locator } from "@playwright/test";
import type { FilePanel } from "./file-panel.ts";
import type { SingleLayout } from "./single-layout.ts";
import type { TouchDrag } from "./touch-drag.ts";

/** A menu or dialog of the app and how to open it in the layout shown. */
export interface Opener {
  readonly title: string;
  readonly open: () => Promise<void>;
}

/**
 * The same user action in whichever layout is shown: the mouse in the dual layout, real touch in
 * the single one. For checks that hold in both layouts (page overflow).
 */
export class AnyLayout {
  readonly #single: SingleLayout;
  readonly #left: FilePanel;
  readonly #right: FilePanel;
  readonly #touchDrag: TouchDrag;

  constructor(single: SingleLayout, left: FilePanel, right: FilePanel, touchDrag: TouchDrag) {
    this.#single = single;
    this.#left = left;
    this.#right = right;
    this.#touchDrag = touchDrag;
  }

  async #isSingle(): Promise<boolean> {
    return this.#single.strip.isVisible();
  }

  /**
   * Shows `first` in the active tab and `second` in another tab (the right panel's in the dual
   * layout, a new tab in the single one), then makes the first tab active again.
   */
  async showTwoFolders(first: [path: string, folder: string], second: [path: string, folder: string]) {
    if (await this.#isSingle()) {
      const single = this.#single;
      await single.goTo(first[0]);
      await single.expectFolder(first[1]);
      await single.newTab();
      await single.goTo(second[0]);
      await single.expectFolder(second[1]);
      await single.tapTab(first[1]);
      await single.expectFolder(first[1]);
    } else {
      await this.#right.goTo(second[0]);
      await this.#right.expectFolder(second[1]);
      await this.#left.goTo(first[0]);
      await this.#left.expectFolder(first[1]);
    }
  }

  /** Goes to `path` in the active tab and waits until it shows `folder`. */
  async goTo(path: string, folder: string): Promise<void> {
    if (await this.#isSingle()) {
      await this.#single.goTo(path);
      await this.#single.expectFolder(folder);
    } else {
      await this.#left.goTo(path);
      await this.#left.expectFolder(folder);
    }
  }

  /** The file list of the active tab. */
  async list(): Promise<Locator> {
    return (await this.#isSingle()) ? this.#single.list : this.#left.list;
  }

  /** Waits until the active tab shows `folder` ("Roots" for the roots overview). */
  async expectFolder(folder: string): Promise<void> {
    if (await this.#isSingle()) await this.#single.expectFolder(folder);
    else await this.#left.expectFolder(folder);
  }

  /** The active tab shows the error of a folder that cannot be listed, containing `text`. */
  async expectListError(text: string): Promise<void> {
    if (await this.#isSingle()) await expect(this.#single.listError).toContainText(text);
    else await expect(this.#left.listError).toContainText(text);
  }

  /** Opens the row `name` of the active tab (a tap on a phone, a double-click with the mouse). */
  async openRow(name: string): Promise<void> {
    if (await this.#isSingle()) await this.#single.tapRow(name);
    else await this.#left.openWithDoubleClick(name);
  }

  /** The menus of the layout shown: the tab menu everywhere, the path and action bar menus on a phone. */
  async menus(tab: string): Promise<Opener[]> {
    const single = this.#single;
    if (!(await this.#isSingle())) return [{ title: `Tab ${tab}`, open: () => this.#left.openTabMenu(tab) }];
    return [
      { title: `Tab ${tab}`, open: () => single.longPressTab(tab) },
      { title: "Path", open: () => single.longPressPathBar() },
      { title: "More actions", open: () => single.action("More actions") },
      { title: "Sort", open: () => single.action("Sort") },
    ];
  }

  async openTabMenu(tab: string): Promise<void> {
    if (await this.#isSingle()) await this.#single.longPressTab(tab);
    else await this.#left.openTabMenu(tab);
  }

  /**
   * Copies the row `name` of the active tab onto the other tab `tab` by dragging. With the mouse the
   * copy starts at the drop; a finger's drop opens the drop menu first: `whileAsked` runs while it
   * shows, then "Copy here" is chosen.
   */
  async copyByDragToTab(name: string, tab: string, whileAsked: () => Promise<void>): Promise<void> {
    // Asked before the drop: an open menu hides the strip from the accessibility tree.
    const single = await this.#isSingle();
    await this.dragRowToTab(name, tab);
    if (!single) return;
    await expect(this.#touchDrag.menu).toBeVisible();
    await whileAsked();
    await this.#touchDrag.choose("Copy here");
  }

  /** Drags the row `name` of the active tab onto the other tab `tab` (a mouse copies, a finger is asked). */
  async dragRowToTab(name: string, tab: string): Promise<void> {
    if (await this.#isSingle()) {
      await this.#single.longPressRow(name);
      await this.#touchDrag.toTab(name, tab);
    } else {
      await this.#left.dragRowTo(name, this.#right.tab(tab));
    }
  }
}
