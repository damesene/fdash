import { expect, type Locator, type Page } from "@playwright/test";
import { MIN_TOUCH_TARGET_PX } from "../../packages/web-core/src/gestures/gesture-constants.ts";

/**
 * Controls look compact on a phone (owner, M4 review): at most this tall, while their hit area
 * keeps the 44 px of brief 11.7 item 11.
 */
const MAX_CONTROL_HEIGHT_PX = 36;

/** An element as the hit test in the page sees it (the e2e code has no DOM types). */
interface HitElement {
  getBoundingClientRect(): { left: number; top: number; width: number; height: number };
  contains(other: unknown): boolean;
  readonly ownerDocument: { elementFromPoint(x: number, y: number): unknown };
}

/** What a touch at the centre and `reach` px above, below, left and right of it hits. */
function hits(element: HitElement, reach: number): boolean[] {
  const box = element.getBoundingClientRect();
  const x = box.left + box.width / 2;
  const y = box.top + box.height / 2;
  const points = [
    [x, y],
    [x, y - reach],
    [x, y + reach],
    [x - reach, y],
    [x + reach, y],
  ] as const;
  return points.map(([px, py]) => {
    const hit = element.ownerDocument.elementFromPoint(px, py);
    return hit !== null && (hit === element || element.contains(hit));
  });
}

/** Geometry of the single layout on a phone: touch targets, rows, header, path and status line. */
export class SingleLayoutChecks {
  readonly #page: Page;
  readonly #main: Locator;

  constructor(page: Page) {
    this.#page = page;
    this.#main = page.getByRole("main");
  }

  /**
   * Every control (at least one) can be hit within 22 px of its centre in every direction (brief
   * 11.7 item 11), while it looks at most 36 px tall; rows are exactly 44 px tall.
   */
  async expectTouchTargets(targets: Locator, kind: "control" | "row" = "control"): Promise<void> {
    // A check over no targets proves nothing: wait for them.
    await expect(targets).not.toHaveCount(0);
    let checked = 0;
    for (const target of await targets.all()) {
      // Rows are measured where they are (scrolling a virtual list replaces them); controls are
      // brought into view first.
      if (kind === "control") {
        // Centred in whatever scrolls it (a sheet, the tab strip), so a control at the edge of a
        // scrolled area is not measured half cut off. The page itself never scrolls (PageFit).
        await target.evaluate(
          (element: { scrollIntoView(options: { block: string; inline: string }): void }) => {
            element.scrollIntoView({ block: "center", inline: "center" });
          },
        );
      } else if (!(await this.#fullyShown(target))) continue;
      const box = await target.boundingBox();
      if (box === null) throw new Error("A touch target has no box");
      checked += 1;
      const name = (await target.getAttribute("aria-label")) ?? (await target.textContent()) ?? "";
      if (kind === "row") expect(Math.round(box.height), `row ${name} height`).toBe(MIN_TOUCH_TARGET_PX);
      else expect(box.height, `${name} visual height`).toBeLessThanOrEqual(MAX_CONTROL_HEIGHT_PX);
      const hit = await target.evaluate(hits, MIN_TOUCH_TARGET_PX / 2 - 1);
      expect(hit, `${name} hit at its centre, above, below, left and right`).toEqual([
        true,
        true,
        true,
        true,
        true,
      ]);
    }
    expect(checked, "touch targets checked").toBeGreaterThan(0);
  }

  /** Whether the row lies fully inside the list's visible area. */
  async #fullyShown(row: Locator): Promise<boolean> {
    const box = await row.boundingBox();
    const list = await this.#main.getByRole("listbox").boundingBox();
    if (box === null || list === null) return false;
    return box.y >= list.y && box.y + box.height <= list.y + list.height;
  }

  /** The list never scrolls sideways: its content is no wider than the list. */
  async expectNoHorizontalScroll(list: Locator): Promise<void> {
    const widths = await list.evaluate((element: { scrollWidth: number; clientWidth: number }) => ({
      scroll: element.scrollWidth,
      client: element.clientWidth,
    }));
    expect(widths.scroll).toBeLessThanOrEqual(widths.client);
  }

  /** A compact row: its name, then size and date on a second, lower line (brief 11.7 item 11). */
  async expectCompactRow(row: Locator, name: string): Promise<void> {
    await expect(row).toHaveAccessibleName(name);
    const lines = await row.evaluate(
      (element: { children: ArrayLike<{ getBoundingClientRect(): { top: number } }> }) =>
        Array.from(element.children, (child) => Math.round(child.getBoundingClientRect().top)),
    );
    expect(new Set(lines).size).toBe(2);
  }

  /**
   * Top to bottom: header, tab strip, path bar, list, the shown tab's status line, action bar; the
   * status line sits right under the list (W-3).
   */
  async expectOrder(list: Locator): Promise<void> {
    const page = this.#page;
    const parts = [
      page.getByRole("banner"),
      page.getByRole("tablist", { name: "Tabs", exact: true }),
      this.#main.getByRole("navigation"),
      list,
      this.#main.getByRole("status", { name: /status$/ }),
      page.getByRole("toolbar", { name: "Actions" }),
    ];
    const boxes = [];
    for (const part of parts) {
      const box = await part.boundingBox();
      if (box === null) throw new Error("A part of the single layout is not shown");
      boxes.push(box);
    }
    for (let index = 1; index < boxes.length; index += 1) {
      const above = boxes[index - 1];
      const below = boxes[index];
      if (above === undefined || below === undefined) continue;
      expect(below.y, `part ${index} below part ${index - 1}`).toBeGreaterThanOrEqual(
        above.y + above.height - 1,
      );
    }
  }

  /**
   * The header is one row: title and buttons side by side, no taller than a touch target; the
   * notice takes no room while it has no text (W-4).
   */
  async expectOneRowHeader(): Promise<void> {
    const banner = this.#page.getByRole("banner");
    const header = await banner.boundingBox();
    expect(header?.height ?? 0).toBeLessThanOrEqual(MIN_TOUCH_TARGET_PX + 4);
    const title = await banner.getByRole("heading", { level: 1 }).boundingBox();
    const tops = [title === null ? -1 : Math.round(title.y + title.height / 2)];
    for (const button of await banner.getByRole("button").all()) {
      const box = await button.boundingBox();
      tops.push(box === null ? -1 : Math.round(box.y + box.height / 2));
    }
    expect(Math.max(...tops) - Math.min(...tops), "title and buttons on one line").toBeLessThanOrEqual(2);
    const notice = await banner.getByRole("status").boundingBox();
    expect((notice?.width ?? 0) * (notice?.height ?? 0), "empty notice area").toBeLessThanOrEqual(1);
  }

  /**
   * Breadcrumbs start at the left while they fit and are cut at the start only when they do not
   * (the current folder stays visible); separators sit on the crumbs' middle line (W-5).
   */
  async expectPath(fits: boolean): Promise<void> {
    const navigation = this.#main.getByRole("navigation");
    const crumbs = await navigation.getByRole("button").all();
    const nav = await navigation.boundingBox();
    const first = await crumbs.at(0)?.boundingBox();
    const last = await crumbs.at(-1)?.boundingBox();
    if (nav == null || first == null || last == null) throw new Error("The path bar is not shown");
    if (fits) expect(first.x - nav.x, "first crumb at the left").toBeLessThanOrEqual(12);
    else expect(first.x, "first crumb cut off").toBeLessThan(nav.x);
    expect(last.x + last.width, "current folder visible").toBeLessThanOrEqual(nav.x + nav.width + 1);
    for (const item of await navigation.getByRole("listitem").all()) {
      const alignment = await item.evaluate(
        (element: {
          ownerDocument: { defaultView: { getComputedStyle(e: unknown): { alignItems: string } } };
        }) => element.ownerDocument.defaultView.getComputedStyle(element).alignItems,
      );
      expect(alignment, "separator centred on the crumb").toBe("center");
    }
  }
}
