import { expect, type Locator, type Page } from "@playwright/test";

/** An element as {@link scrollBody} sees it (the e2e code has no DOM types). */
interface Scrollable {
  readonly children: ArrayLike<Scrollable>;
  readonly scrollHeight: number;
  readonly clientHeight: number;
  readonly ownerDocument: {
    readonly defaultView: { getComputedStyle(element: Scrollable): { readonly overflowY: string } } | null;
  };
  scrollTop: number;
}

/**
 * Runs in the page: scrolls what scrolls in the dialog (its body, and a list beside it) to `fraction` of its range.
 * Returns the longest range, 0 when nothing in the dialog scrolls.
 */
function scrollBody(dialog: Scrollable, fraction: number): number {
  let longest = 0;
  const queue: Scrollable[] = Array.from(dialog.children);
  for (let element = queue.shift(); element !== undefined; element = queue.shift()) {
    const range = element.scrollHeight - element.clientHeight;
    const overflow = element.ownerDocument.defaultView?.getComputedStyle(element).overflowY;
    if (range > 1 && (overflow === "auto" || overflow === "scroll")) {
      element.scrollTop = range * fraction;
      longest = Math.max(longest, range);
    } else queue.push(...Array.from(element.children));
  }
  return longest;
}

/**
 * Checks that a dialog keeps its title and its action buttons in view while its body scrolls
 * (owner 2026-12-21: the actions bar never scrolls away). The ui-kit `Dialog`, `Sheet` and `Modal`
 * draw it so; this proves it in a real browser.
 */
export class DialogFrame {
  readonly #page: Page;

  constructor(page: Page) {
    this.#page = page;
  }

  /**
   * Scrolls the body of `dialog` to the middle, the end and back to the start; at each stop the
   * heading and every button named in `actions` lie inside the viewport and are not covered.
   * `mustScroll`: the window is small enough that the body has to scroll (else only the fit holds).
   */
  async expectActionsPinned(dialog: Locator, actions: readonly string[], mustScroll = true): Promise<void> {
    await expect(dialog).toBeVisible();
    for (const fraction of [0.5, 1, 0]) {
      const range = await dialog.evaluate(scrollBody, fraction);
      if (mustScroll) expect(range, "the dialog body scrolls").toBeGreaterThan(0);
      await this.#expectTitleOnScreen(dialog);
      for (const name of actions) {
        await this.#expectOnScreen(dialog.getByRole("button", { name, exact: true }), name);
      }
    }
  }

  /** Every heading of the dialog that is drawn: the settings' own name can be there for a screen reader only. */
  async #expectTitleOnScreen(dialog: Locator): Promise<void> {
    let drawn = 0;
    for (const heading of await dialog.getByRole("heading", { level: 2 }).all()) {
      if (((await heading.boundingBox())?.width ?? 0) <= 1) continue;
      drawn += 1;
      await this.#expectOnScreen(heading, "title");
    }
    expect(drawn, "the dialog has a title").toBeGreaterThan(0);
  }

  async #expectOnScreen(element: Locator, name: string): Promise<void> {
    const box = await element.boundingBox();
    const viewport = this.#page.viewportSize();
    expect(box, `${name} is laid out`).not.toBeNull();
    if (box === null || viewport === null) return;
    expect(box.y, `${name} top`).toBeGreaterThanOrEqual(0);
    expect(box.x, `${name} left`).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height, `${name} bottom`).toBeLessThanOrEqual(viewport.height + 0.5);
    expect(box.x + box.width, `${name} right`).toBeLessThanOrEqual(viewport.width + 0.5);
    // Nothing (the scrolled body) lies over its centre. A disabled button lets the pointer through
    // to the bar that holds it, which is not covering it.
    const covered = await element.evaluate(
      (
        node: { getBoundingClientRect(): { x: number; y: number; width: number; height: number } } & {
          ownerDocument: { elementFromPoint(x: number, y: number): unknown };
          contains(other: unknown): boolean;
        },
      ) => {
        const rect = node.getBoundingClientRect();
        const hit = node.ownerDocument.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
        const holder = hit as { contains(other: unknown): boolean } | null;
        return !(node.contains(hit) || holder?.contains(node) === true);
      },
    );
    expect(covered, `${name} is not covered`).toBe(false);
  }
}
