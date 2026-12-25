import { expect, type Locator, type Page } from "@playwright/test";

/** What the checks read of an element in the page (the e2e code is compiled without the DOM types). */
interface PageElement {
  readonly ownerDocument: {
    readonly activeElement: unknown;
    readonly defaultView: {
      getComputedStyle(element: unknown): { readonly outlineStyle: string; readonly outlineWidth: string };
    } | null;
  };
}

/** Runs in the page: whether the element has the focus. */
function hasFocus(element: PageElement): boolean {
  return element === element.ownerDocument.activeElement;
}

/** Runs in the page: the element's outline style and width in pixels. */
function outlineOf(element: PageElement): { style: string; width: number } {
  const style = element.ownerDocument.defaultView?.getComputedStyle(element);
  return { style: style?.outlineStyle ?? "none", width: Number.parseFloat(style?.outlineWidth ?? "0") };
}

/**
 * Keyboard access checks (docs/progress/m6-accessibility.md): reaching controls by keys alone and
 * seeing where the focus is, also with forced colours (Windows high contrast).
 */
export class KeyboardAccess {
  readonly #page: Page;

  constructor(page: Page) {
    this.#page = page;
  }

  /** Presses Tab, or another key that moves the focus, until `target` has it (at most `limit` presses). */
  async tabTo(target: Locator, limit = 6, key = "Tab"): Promise<void> {
    for (let press = 0; press < limit; press += 1) {
      if (await target.evaluate(hasFocus)) return;
      await this.#page.keyboard.press(key);
    }
    await expect(target).toBeFocused();
  }

  /** The element with the focus draws a visible outline (forced colours paint outlines only). */
  async expectFocusOutline(target: Locator): Promise<void> {
    await expect(target).toBeFocused();
    const outline = await target.evaluate(outlineOf);
    expect(outline.style, "the focused element's outline").not.toBe("none");
    expect(outline.width, "the focused element's outline width").toBeGreaterThanOrEqual(1);
  }

  /** The page's title (the window's name). */
  async expectTitle(title: string): Promise<void> {
    await expect(this.#page).toHaveTitle(title);
  }

  /**
   * The status line's buttons on a phone (owner decision 2026-12-23, WCAG 2.5.8): each at least
   * 24 px square, inside the status line (`line`, its messages region), and no two overlapping.
   * `others` are buttons of the line outside its messages region (the jobs button).
   */
  async expectStatusLineTargets(line: Locator, others: readonly Locator[]): Promise<void> {
    const lineBox = await line.boundingBox();
    if (lineBox === null) throw new Error("The status line is not shown");
    const targets = [...(await line.getByRole("button").all()), ...others];
    expect(targets.length, "the status line's buttons").toBeGreaterThan(1);
    const boxes: { name: string; x: number; y: number; width: number; height: number }[] = [];
    for (const target of targets) {
      const box = await target.boundingBox();
      if (box === null) throw new Error("A status line button is not shown");
      boxes.push({ name: (await target.getAttribute("aria-label")) ?? "button", ...box });
    }
    for (const box of boxes) {
      expect(box.width, `${box.name} width`).toBeGreaterThanOrEqual(24);
      expect(box.height, `${box.name} height`).toBeGreaterThanOrEqual(24);
      expect(box.y, `${box.name} inside the line`).toBeGreaterThanOrEqual(lineBox.y - 0.5);
      expect(box.y + box.height, `${box.name} inside the line`).toBeLessThanOrEqual(
        lineBox.y + lineBox.height + 0.5,
      );
    }
    for (const [index, a] of boxes.entries()) {
      for (const b of boxes.slice(index + 1)) {
        const apart =
          a.x + a.width <= b.x + 0.5 ||
          b.x + b.width <= a.x + 0.5 ||
          a.y + a.height <= b.y + 0.5 ||
          b.y + b.height <= a.y + 0.5;
        expect(apart, `${a.name} and ${b.name} do not overlap`).toBe(true);
      }
    }
  }
}
