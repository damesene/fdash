import { expect, type Locator, type Page } from "@playwright/test";
import { type Density, listMetrics, PATH_ROW_HEIGHT_PX } from "../../packages/ui-kit/src/density.ts";
import { MIN_TOUCH_TARGET_PX } from "../../packages/web-core/src/gestures/gesture-constants.ts";
import { expectRootCrumbJoins } from "./crumb-gap.ts";

/**
 * Controls look compact on a phone (owner, M4 review): at most this tall, while their hit area
 * keeps the 44 px of brief 11.7 item 11.
 */
const MAX_CONTROL_HEIGHT_PX = 36;

/** The row icon's own target is at least this wide (it is as tall as the row). */
const MIN_ROW_ICON_TARGET_PX = 48;

/** An element as the hit test in the page sees it (the e2e code has no DOM types). */
interface HitElement {
  readonly tagName: string;
  getAttribute(name: string): string | null;
  getBoundingClientRect(): { left: number; top: number; width: number; height: number };
  closest(selector: string): HitElement | null;
  contains(other: unknown): boolean;
  readonly ownerDocument: { elementFromPoint(x: number, y: number): HitElement | null };
}

/**
 * What a touch at the centre and `reach.y` px above and below, `reach.x` px left and right of it
 * hits: `true` for the element itself, otherwise what was hit instead (so a failure says what is
 * in the way).
 */
function hits(element: HitElement, reach: { readonly x: number; readonly y: number }): (true | string)[] {
  const box = element.getBoundingClientRect();
  const x = box.left + box.width / 2;
  const y = box.top + box.height / 2;
  const points = [
    [x, y],
    [x, y - reach.y],
    [x, y + reach.y],
    [x - reach.x, y],
    [x + reach.x, y],
  ] as const;
  return points.map(([px, py]) => {
    const hit = element.ownerDocument.elementFromPoint(px, py);
    if (hit !== null && (hit === element || element.contains(hit))) return true;
    if (hit === null) return "nothing";
    // A tab's own close button may take the tab's end: its target lies over the tab's text by
    // design (owner decision 2026-12-21); it never reaches another tab (`expectCloseTarget`).
    const closes = `Close ${element.getAttribute("aria-label") ?? ""}`;
    if (hit.closest("button")?.getAttribute("aria-label") === closes) return true;
    const name = hit.getAttribute("aria-label") ?? hit.getAttribute("role") ?? "";
    return `${hit.tagName.toLowerCase()} ${name} at ${Math.round(px)},${Math.round(py)}`.trim();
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
   * 11.7 item 11), while it looks at most 36 px tall. Rows are exactly as tall as `density.ts`
   * says for touch (36 px compact, 44 px comfortable) and can be hit over their whole height; a
   * row's type icon is a target of its own, the row's height and at least 48 px wide (owner
   * decision 2026-12-20). Controls of the path row (`pathRow`) are hit 44 px wide but only over the
   * row's height, `PATH_ROW_HEIGHT_PX` (owner decision 2026-12-20: the row is mostly read).
   */
  async expectTouchTargets(
    targets: Locator,
    kind: "control" | "pathRow" | "row" | "rowIcon" = "control",
    density: Density = "compact",
  ): Promise<void> {
    // A check over no targets proves nothing: wait for them.
    await expect(targets).not.toHaveCount(0);
    let checked = 0;
    for (const target of await targets.all()) {
      // Rows are measured where they are (scrolling a virtual list replaces them); controls are
      // brought into view first.
      if (kind === "control" || kind === "pathRow") {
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
      const rowHeight = listMetrics("coarse", density).twoLineRowHeight;
      if (kind === "control" || kind === "pathRow") {
        expect(box.height, `${name} visual height`).toBeLessThanOrEqual(MAX_CONTROL_HEIGHT_PX);
      } else {
        expect(Math.round(box.height), `${kind} ${name} height`).toBe(rowHeight);
      }
      if (kind === "rowIcon") {
        expect(box.width, `row icon ${name} width`).toBeGreaterThanOrEqual(MIN_ROW_ICON_TARGET_PX);
      }
      // A row (and its icon) is hit over its whole height, and never through a neighbour.
      const control = MIN_TOUCH_TARGET_PX / 2 - 1;
      const reach =
        kind === "control"
          ? { x: control, y: control }
          : kind === "pathRow"
            ? { x: control, y: PATH_ROW_HEIGHT_PX / 2 - 1 }
            : { x: rowHeight / 2 - 1, y: rowHeight / 2 - 1 };
      const hit = await target.evaluate(hits, reach);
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

  /**
   * The root crumb (owner decision 2026-12-21: tapped further left) keeps its `/` where it was, in
   * the middle of its finger-wide area, and is hit over that area's left half, the whole row tall;
   * the crumb after it lies over the right half.
   */
  async expectRootCrumbTarget(): Promise<void> {
    const root = this.#main.getByRole("navigation").getByRole("button", { name: "Roots", exact: true });
    const box = await root.boundingBox();
    const slash = await root.evaluate(
      (element: { firstElementChild: { getBoundingClientRect(): { right: number } } | null }) =>
        element.firstElementChild?.getBoundingClientRect().right ?? 0,
    );
    if (box === null) throw new Error("The root crumb has no box");
    expect(box.width, "root crumb width").toBeGreaterThanOrEqual(MIN_TOUCH_TARGET_PX);
    expect(Math.abs(slash - (box.x + box.width / 2)), "the / ends in the middle").toBeLessThanOrEqual(1);
    const half = MIN_TOUCH_TARGET_PX / 2;
    const y = box.y + box.height / 2;
    const reachY = PATH_ROW_HEIGHT_PX / 2 - 1;
    for (const [x, py] of [
      [box.x + 2, y],
      [box.x + half - 2, y],
      [box.x + half / 2, y - reachY],
      [box.x + half / 2, y + reachY],
    ] as const) {
      const hit = await root.evaluate(
        (element: HitElement, [px, ppy]: readonly [number, number]) => {
          const at = element.ownerDocument.elementFromPoint(px, ppy);
          return at !== null && (at === element || element.contains(at));
        },
        [x, py] as const,
      );
      expect(hit, `root crumb hit at ${Math.round(x)},${Math.round(py)}`).toBe(true);
    }
  }

  /**
   * The root crumb's `/` sits right before the crumb named `next` (owner decision 2026-12-21).
   */
  async expectRootCrumbJoins(next: string): Promise<void> {
    await expectRootCrumbJoins(this.#main.getByRole("navigation"), "Roots", next);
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

  /**
   * A compact row: its type icon, its name, then date and size on a second, lower line in smaller
   * text (brief 11.7 item 11).
   */
  async expectCompactRow(row: Locator, name: string): Promise<void> {
    await expect(row).toHaveAccessibleName(name);
    const icon = row.getByTestId("row-icon");
    await expect(icon).toBeVisible();
    // A type icon is either a built-in glyph (an SVG) or a plugin's icon drawn as a CSS mask.
    expect(
      await icon.evaluate(
        (element: {
          querySelector(selector: string): unknown;
          readonly ownerDocument: { defaultView: { getComputedStyle(e: unknown): { maskImage: string } } };
        }) => {
          if (element.querySelector("svg") !== null) return true;
          const mask = element.querySelector('[data-testid="plugin-icon"]');
          if (mask === null) return false;
          return element.ownerDocument.defaultView.getComputedStyle(mask).maskImage.startsWith("url(");
        },
      ),
      "type icon drawn",
    ).toBe(true);
    const lines = await row.evaluate(
      (element: {
        querySelectorAll(selector: string): ArrayLike<{
          readonly textContent: string | null;
          readonly childElementCount: number;
          getBoundingClientRect(): { top: number };
          readonly ownerDocument: { defaultView: { getComputedStyle(e: unknown): { fontSize: string } } };
        }>;
      }) =>
        Array.from(element.querySelectorAll("span"))
          .filter((span) => span.childElementCount === 0 && (span.textContent ?? "") !== "")
          .map((span) => ({
            top: Math.round(span.getBoundingClientRect().top),
            size: Number.parseFloat(span.ownerDocument.defaultView.getComputedStyle(span).fontSize),
            text: span.textContent ?? "",
          })),
    );
    const nameLine = lines.find((line) => line.text === name);
    const meta = lines.find((line) => line.text.includes("|"));
    if (nameLine === undefined || meta === undefined) throw new Error(`row ${name} has no name or meta line`);
    expect(meta.top, "meta line below the name").toBeGreaterThan(nameLine.top);
    expect(meta.size, "meta text smaller than the name").toBeLessThan(nameLine.size);
  }

  /**
   * Top to bottom: header (with the tab strip, owner decision 2026-12-21), path bar, list, the shown
   * tab's status line, action bar; the status line sits right under the list (W-3).
   */
  async expectOrder(list: Locator): Promise<void> {
    const page = this.#page;
    const parts = [
      page.getByRole("banner"),
      this.#main.getByRole("navigation"),
      list,
      page.getByRole("status", { name: /panel status$/ }),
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
   * `part` (the jobs row) sits right above the status line, which sits right on the action bar,
   * both full width (owner decision 2026-12-21).
   */
  async expectAboveStatusLine(part: Locator): Promise<void> {
    const box = await part.boundingBox();
    const line = await this.#page.getByRole("status", { name: "Messages", exact: true }).boundingBox();
    const bar = await this.#page.getByRole("toolbar", { name: "Actions" }).boundingBox();
    if (box === null || line === null || bar === null)
      throw new Error("The part, status line or action bar is not shown");
    // The status line's top border lies between the row and its messages.
    expect(Math.abs(box.y + box.height - line.y), "the row on the status line").toBeLessThan(3);
    expect(Math.abs(line.y + line.height - bar.y), "the status line on the action bar").toBeLessThan(3);
    expect(Math.abs(box.width - bar.width)).toBeLessThan(2);
  }

  /**
   * The header is one row (owner decision 2026-12-21): the title (the logo of the app menu), the
   * tabs and New tab side by side, no taller than a touch target, and no messages (they show in
   * the status line; W-4).
   */
  async expectOneRowHeader(): Promise<void> {
    const banner = this.#page.getByRole("banner");
    const header = await banner.boundingBox();
    expect(header?.height ?? 0).toBeLessThanOrEqual(MIN_TOUCH_TARGET_PX + 4);
    const title = await banner.getByRole("heading", { level: 1 }).boundingBox();
    const tops = [title === null ? -1 : Math.round(title.y + title.height / 2)];
    for (const control of await banner.getByRole("button").or(banner.getByRole("tab")).all()) {
      const box = await control.boundingBox();
      tops.push(box === null ? -1 : Math.round(box.y + box.height / 2));
    }
    expect(tops.length, "the logo, a tab and New tab").toBeGreaterThanOrEqual(4);
    expect(Math.max(...tops) - Math.min(...tops), "title, tabs and buttons on one line").toBeLessThanOrEqual(
      2,
    );
    await expect(banner.getByRole("status")).toHaveCount(0);
  }

  /** The path row is as tall as `PATH_ROW_HEIGHT_PX` (36 px, a list row; owner decision 2026-12-20). */
  async expectPathRowHeight(): Promise<void> {
    const crumbs = this.#main.getByRole("navigation");
    await expect
      .poll(() =>
        crumbs.evaluate(
          (element: { parentElement: { getBoundingClientRect(): { height: number } } | null }) =>
            Math.round(element.parentElement?.getBoundingClientRect().height ?? 0),
        ),
      )
      .toBe(PATH_ROW_HEIGHT_PX);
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
