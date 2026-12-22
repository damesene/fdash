import { expect, type Locator, type Page } from "@playwright/test";
import {
  EDGE_EXCLUSION_PX,
  LEFT_EDGE_SWIPE_PX,
  LONG_PRESS_MS,
} from "../../packages/web-core/src/gestures/gesture-constants.ts";
import { FileRows } from "./file-rows.ts";
import { Touch } from "./touch.ts";

/**
 * The pages of the single layout (brief 11.7) and the gestures on them, with real touch input:
 * paging between tabs, the direction lock against scrolling. `SingleLayout`
 * adds the parts around the pages.
 */
export class SinglePager extends FileRows {
  protected readonly page: Page;
  readonly touch: Touch;

  constructor(page: Page) {
    super();
    this.page = page;
    this.touch = new Touch(page);
  }

  get main(): Locator {
    return this.page.getByRole("main");
  }

  /** The list of the shown tab (pages out of view are inert and hidden from it). */
  get list(): Locator {
    return this.main.getByRole("listbox");
  }

  /** Name of the row under the shown list's cursor (the listbox's active descendant). */
  async cursor(): Promise<string> {
    const id = await this.list.getAttribute("aria-activedescendant");
    if (id === null) return "";
    return (await this.page.locator(`[id="${id}"]`).getAttribute("aria-label")) ?? "";
  }

  async expectCursor(name: string): Promise<void> {
    await expect.poll(() => this.cursor()).toBe(name);
  }

  /** How far the shown list is scrolled down. */
  async listScrollTop(): Promise<number> {
    return this.list.evaluate((element: { scrollTop: number }) => element.scrollTop);
  }

  /** A point inside the shown list at fractions of its width and height. */
  async #listPoint(fx: number, fy: number) {
    await this.expectSettled();
    return this.touch.pointOf(this.list, fx, fy);
  }

  /** The page in view: the shown tab's list, or the "Bookmarks" page. */
  get #shownPage(): Locator {
    return this.list.or(this.main.getByRole("region", { name: "Bookmarks" }));
  }

  /** Waits until the pages came to rest with one page exactly in view. */
  async expectSettled(): Promise<void> {
    await expect
      .poll(async () => {
        const box = (await this.#shownPage.count()) === 1 ? await this.#shownPage.boundingBox() : null;
        return box === null ? null : Math.round(box.x);
      })
      .toBe(0);
  }

  async #swipe(direction: "left" | "right"): Promise<void> {
    await this.expectSettled();
    const page = this.#shownPage;
    const from = await this.touch.pointOf(page, direction === "left" ? 0.8 : 0.2, 0.5);
    const to = await this.touch.pointOf(page, direction === "left" ? 0.15 : 0.85, 0.5);
    await this.touch.swipe(from, to);
    await this.expectSettled();
  }

  /**
   * Drags the shown page halfway to the left, holds and lets go. Returns its left edge on every
   * frame after the release, how many distinct positions lay between the start and the end (a
   * glide has several, a jump none) and whether it only ever moved left.
   */
  async releaseHalfwayLeft(): Promise<{ positions: number[]; between: number; onlyForward: boolean }> {
    await this.expectSettled();
    const page = this.#shownPage;
    const from = await this.touch.pointOf(page, 0.8, 0.5);
    const to = await this.touch.pointOf(page, 0.3, 0.5);
    await this.touch.press(from);
    await this.touch.moveTo(from, to, 300, 12);
    const positions = await this.touch.releaseWatching(to, page);
    await this.expectSettled();
    const first = positions[0] ?? 0;
    const last = positions[positions.length - 1] ?? 0;
    const between = new Set(positions.filter((x) => x < first - 1 && x > last + 1).map(Math.round)).size;
    const onlyForward = positions.every((x, i) => i === 0 || x <= (positions[i - 1] ?? x) + 0.5);
    return { positions, between, onlyForward };
  }

  /**
   * Drags the shown page halfway to the left, then a second finger lands before the first lifts
   * (a pinch or a stray touch).
   */
  async swipeHalfwayThenSecondFinger(): Promise<void> {
    await this.expectSettled();
    const page = this.#shownPage;
    const from = await this.touch.pointOf(page, 0.8, 0.5);
    const to = await this.touch.pointOf(page, 0.4, 0.5);
    await this.touch.press(from);
    await this.touch.moveTo(from, to, 240, 12);
    await this.touch.secondFingerThenLift(to, await this.touch.pointOf(page, 0.5, 0.8));
  }

  /**
   * Swipes the shown page to the right and taps `target` at once, while the pages still glide
   * after the finger lifted (a quick tap on a tab right after a swipe).
   */
  async swipeRightThenTap(target: Locator): Promise<void> {
    await this.expectSettled();
    const page = this.#shownPage;
    const from = await this.touch.pointOf(page, 0.2, 0.5);
    const to = await this.touch.pointOf(page, 0.85, 0.5);
    const point = await this.touch.pointOf(target);
    await this.touch.press(from);
    await this.touch.moveTo(from, to);
    await this.touch.releaseAtOnce(to);
    await this.touch.holdAt(point, 50);
    await this.expectSettled();
  }

  /**
   * Flicks the shown page sideways with a slight upward drift, the finger lifting while it moves
   * (how a hand swipes), then waits until the pages rest.
   */
  async flick(direction: "left" | "right"): Promise<void> {
    await this.expectSettled();
    const page = this.#shownPage;
    const from = await this.touch.pointOf(page, direction === "left" ? 0.8 : 0.2, 0.55);
    const to = await this.touch.pointOf(page, direction === "left" ? 0.15 : 0.85, 0.5);
    await this.touch.flick(from, to);
    await this.expectSettled();
  }

  /** Swipes the shown page to the left (towards the next tab). */
  async swipeLeft(): Promise<void> {
    await this.#swipe("left");
  }

  /** Swipes the shown page to the right (towards the previous tab). */
  async swipeRight(): Promise<void> {
    await this.#swipe("right");
  }

  /**
   * A swipe to the right starting in the left edge zone (the `edge-swipe` module brings in the
   * "Bookmarks" page from any tab; from the first tab it is the left neighbour anyway).
   */
  async swipeFromLeftEdge(): Promise<void> {
    await this.expectSettled();
    await this.swipeFromEdge("left", LEFT_EDGE_SWIPE_PX / 2);
    await this.expectSettled();
  }

  /**
   * A swipe across the page starting `offset` px from the left or right screen edge, towards the
   * other side. Inside {@link LEFT_EDGE_SWIPE_PX} of the left edge it is an edge swipe;
   * inside {@link EDGE_EXCLUSION_PX} of the right edge it belongs to the system.
   */
  async swipeFromEdge(edge: "left" | "right", offset: number): Promise<void> {
    const middle = await this.#listPoint(0.5, 0.5);
    const width = this.page.viewportSize()?.width ?? 0;
    const x = edge === "left" ? offset : width - offset;
    await this.touch.swipe({ x, y: middle.y }, { x: edge === "left" ? x + 300 : x - 300, y: middle.y });
  }

  /**
   * A mostly vertical gesture with a sideways part (angle above 30 degrees from horizontal) that
   * on its own would turn the page.
   */
  async swipeDiagonallyUp(): Promise<void> {
    const from = await this.#listPoint(0.8, 0.85);
    await this.touch.swipe(from, { x: from.x - 160, y: from.y - 380 }, 300, 16);
  }

  /**
   * A 280 px swipe to the left and up at `degrees` from horizontal (the direction lock decides at
   * 30 degrees: flatter turns the page, steeper scrolls the list).
   */
  async swipeAtAngle(degrees: number): Promise<void> {
    const from = await this.#listPoint(0.85, 0.8);
    const radians = (degrees * Math.PI) / 180;
    const to = { x: from.x - 280 * Math.cos(radians), y: from.y - 280 * Math.sin(radians) };
    await this.touch.swipe(from, to, 300, 16);
  }

  /**
   * Puts a finger down in the left edge zone and drags it slowly to the right by `fraction` of the
   * screen width. Returns the left edge of the "Bookmarks" page while the finger is down (`null`
   * when it is not drawn; the page is inert until it is in view) and a release that lifts it.
   */
  async dragFromLeftEdge(
    fraction: number,
  ): Promise<{ readonly bookmarksX: number | null; readonly release: () => Promise<void> }> {
    await this.expectSettled();
    const middle = await this.#listPoint(0.5, 0.5);
    const width = this.page.viewportSize()?.width ?? 0;
    const from = { x: LEFT_EDGE_SWIPE_PX / 2, y: middle.y };
    const to = { x: from.x + width * fraction, y: middle.y };
    await this.touch.press(from);
    await this.touch.moveTo(from, to, 600, 12);
    const drawn = this.main.getByRole("region", { name: "Bookmarks", includeHidden: true });
    const box = (await drawn.count()) === 1 ? await drawn.boundingBox() : null;
    return { bookmarksX: box === null ? null : box.x, release: () => this.touch.release(to) };
  }

  /** Scrolls the shown list down by a vertical swipe starting in the left edge zone. */
  async scrollListDownFromLeftEdge(): Promise<void> {
    const from = await this.#listPoint(0.5, 0.85);
    const x = LEFT_EDGE_SWIPE_PX / 2;
    await this.touch.swipe({ x, y: from.y }, { x, y: from.y - 400 }, 300, 16);
  }

  /** A point of the row `name` in the left edge zone. */
  async #rowAtLeftEdge(name: string) {
    await this.expectSettled();
    const { y } = await this.touch.pointOf(this.row(name));
    return { x: LEFT_EDGE_SWIPE_PX / 2, y };
  }

  /** Taps the row `name` in the left edge zone. */
  async tapRowAtLeftEdge(name: string): Promise<void> {
    await this.touch.holdAt(await this.#rowAtLeftEdge(name), 50);
  }

  /** Long-presses the row `name` in the left edge zone. */
  async longPressRowAtLeftEdge(name: string): Promise<void> {
    await this.touch.holdAt(await this.#rowAtLeftEdge(name), LONG_PRESS_MS + 250);
  }

  /** Scrolls the shown list down by a vertical swipe. */
  async scrollListDown(): Promise<void> {
    const from = await this.#listPoint(0.5, 0.85);
    await this.touch.swipe(from, { x: from.x, y: from.y - 400 }, 300, 16);
  }
}
