import { expect, type Locator, type Page } from "@playwright/test";
import { LEFT_EDGE_SWIPE_PX } from "../../packages/web-core/src/gestures/gesture-constants.ts";
import { PlacesList } from "./menus.ts";
import type { Point, Touch } from "./touch.ts";

/**
 * The places drawer of the single layout ("Bookmarks", owner decision 2026-12-22): the places view
 * slides in from the left over everything below the header, the shown tab showing under a scrim
 * beside it. Real touch input opens it (from the pager, `SinglePager`) and closes it here.
 */
export class PlacesDrawer {
  readonly #page: Page;
  readonly #touch: Touch;
  /** The strip's selected tab (none while the drawer is open). */
  readonly #activeTab: Locator;

  constructor(page: Page, touch: Touch, activeTab: Locator) {
    this.#page = page;
    this.#touch = touch;
    this.#activeTab = activeTab;
  }

  /** The drawer, a dialog named like the places view. */
  get dialog(): Locator {
    return this.#page.getByRole("dialog", { name: "Bookmarks", exact: true });
  }

  /** The places view in the drawer; its buttons are tapped. */
  get list(): PlacesList {
    return new PlacesList(this.dialog, (target) => this.#touch.tap(target));
  }

  /** Whether the drawer rests open at the left edge (no tab is selected then) or is gone. */
  async expectOpen(open: boolean): Promise<void> {
    if (!open) {
      await expect(this.dialog).toBeHidden();
      return;
    }
    await expect(this.dialog).toBeVisible();
    await expect(this.#activeTab).toHaveCount(0);
    await expect.poll(async () => Math.round((await this.dialog.boundingBox())?.x ?? -1)).toBe(0);
  }

  /** No dialog is open: neither the drawer nor anything a tap could have opened (a viewer, a menu). */
  async expectNoDialog(): Promise<void> {
    await expect(this.#page.getByRole("dialog")).toHaveCount(0);
  }

  /** The drawer is about 85 % of the screen wide, leaving the shown tab in view beside it. */
  async expectWidth(): Promise<void> {
    const box = await this.dialog.boundingBox();
    const width = this.#page.viewportSize()?.width ?? 0;
    expect(box?.width ?? 0).toBeGreaterThan(width * 0.8);
    expect(box?.width ?? 0).toBeLessThan(width * 0.9);
  }

  /** A point on the scrim: below the drawer's middle, halfway between its right edge and the screen's. */
  async #scrimPoint(): Promise<Point> {
    const box = await this.dialog.boundingBox();
    if (box === null) throw new Error("The drawer is not open");
    const width = this.#page.viewportSize()?.width ?? 0;
    return { x: (box.x + box.width + width) / 2, y: box.y + box.height / 2 };
  }

  /** Taps the shown tab beside the drawer (the scrim over it). */
  async tapScrim(): Promise<void> {
    await this.#touch.holdAt(await this.#scrimPoint(), 50);
  }

  /** Swipes the drawer to the left, as a hand pushes it away. */
  async swipeClosed(): Promise<void> {
    await this.expectOpen(true);
    const from = await this.#touch.pointOf(this.dialog, 0.8, 0.5);
    await this.#touch.swipe(from, { x: 10, y: from.y });
  }

  /**
   * Puts a finger down in the left edge zone of the shown list at `y` and drags it slowly to the
   * right by `fraction` of the screen width. Returns the drawer's left edge and width while the
   * finger is down (`null` when it is not drawn), how far the finger moved, and a release that
   * lifts it.
   */
  async dragFromLeftEdge(
    y: number,
    fraction: number,
  ): Promise<{
    readonly box: { readonly x: number; readonly width: number } | null;
    readonly moved: number;
    readonly release: () => Promise<void>;
  }> {
    const width = this.#page.viewportSize()?.width ?? 0;
    const from = { x: LEFT_EDGE_SWIPE_PX / 2, y };
    const to = { x: from.x + width * fraction, y };
    await this.#touch.press(from);
    await this.#touch.moveTo(from, to, 600, 12);
    const drawn = this.#page.getByRole("dialog", { name: "Bookmarks", includeHidden: true });
    const box = (await drawn.count()) === 1 ? await drawn.boundingBox() : null;
    return { box, moved: to.x - from.x, release: () => this.#touch.release(to) };
  }

  /**
   * Nothing of `targets` (the path row, the action bar) can be reached while the drawer is open:
   * each lies in an inert part, and a tap at its centre lands on the drawer or its scrim.
   */
  async expectCovers(targets: readonly Locator[]): Promise<void> {
    for (const target of targets) {
      const reached = await target.evaluate((element: CoveredElement) => {
        const box = element.getBoundingClientRect();
        const hit = element.ownerDocument.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
        return { inert: element.closest("[inert]") !== null, hit: hit !== null && element.contains(hit) };
      });
      expect(reached).toEqual({ inert: true, hit: false });
    }
  }
}

/** The parts of a DOM element the covering check reads (the e2e code has no DOM types). */
interface CoveredElement {
  getBoundingClientRect(): { x: number; y: number; width: number; height: number };
  closest(selector: string): unknown;
  contains(other: unknown): boolean;
  readonly ownerDocument: { elementFromPoint(x: number, y: number): unknown };
}
