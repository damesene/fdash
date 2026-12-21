import { expect, type Locator, type Page } from "@playwright/test";

/** A chip's buttons: the glyph at its start, the X at its end, and the label between (details). */
export type ChipButton = "Start" | "Retry" | "Answer" | "Cancel" | "Discard" | "Remove";

/** A point on the page in CSS pixels. */
interface Point {
  readonly x: number;
  readonly y: number;
}

/**
 * The jobs bar (owner decision 2026-12-21): a region "Pending jobs" above the phone's action bar or
 * the desktop's function keys while something is not finished, with a chip (a list item named by
 * its label) per job, newest on the left, and "All jobs (1 running, 1 failed)" at its right end.
 * A chip's Start or Retry sits at its start, its X (Cancel, Discard, Remove) at its end; each
 * target reaches about 40 px inwards from the chip's edge on touch, never outside the chip. The
 * label between them is a button named "<label>: <state>" that opens the job's details.
 */
export class JobsBar {
  readonly #page: Page;
  readonly region: Locator;

  constructor(page: Page) {
    this.#page = page;
    this.region = page.getByRole("region", { name: "Pending jobs", exact: true });
  }

  /** "All jobs" at the bar's right end, named with its counts. */
  get all(): Locator {
    return this.region.getByRole("button", { name: /^All jobs/ });
  }

  chip(label: string): Locator {
    return this.region.getByRole("listitem", { name: label, exact: true });
  }

  /** A chip's glyph button, e.g. `Start Copy · a.txt here` or `Cancel Slow demo task`. */
  button(label: string, action: ChipButton): Locator {
    const name = action === "Start" ? `Start ${label} here` : `${action} ${label}`;
    return this.chip(label).getByRole("button", { name, exact: true });
  }

  /** The label between the glyphs, which opens the job's details ("Copy · a.txt: Not started"). */
  details(label: string): Locator {
    return this.chip(label).getByRole("button", { name: new RegExp(`^${escapeRegExp(label)}: `) });
  }

  /** A running chip's progress (its background fill). */
  progress(label: string): Locator {
    return this.chip(label).getByRole("progressbar", { name: `Progress of ${label}`, exact: true });
  }

  /** The chips shown, left to right; `[]`: the bar is hidden. */
  async expectChips(labels: readonly string[]): Promise<void> {
    if (labels.length === 0) {
      await expect(this.region).toHaveCount(0);
      return;
    }
    await expect
      .poll(() =>
        this.region
          .getByRole("listitem")
          .evaluateAll((elements: { getAttribute(name: string): string | null }[]) =>
            elements.map((element) => element.getAttribute("aria-label")),
          ),
      )
      .toEqual([...labels]);
  }

  /** All jobs says what is there ("1 running, 1 failed") and draws the counts. */
  async expectAll(counts: string, badges: readonly string[]): Promise<void> {
    await expect(this.all).toHaveAccessibleName(`All jobs (${counts})`);
    await expect(this.all.getByTestId("count-badge")).toHaveText([...badges]);
  }

  /** The bar never scrolls sideways, and its chips stay inside it. */
  async expectNoSidewaysScroll(): Promise<void> {
    const sizes = await this.region.evaluate(
      (element: { scrollWidth: number; clientWidth: number; querySelector(selector: string): unknown }) => {
        const list = element.querySelector("ul") as { scrollWidth: number; clientWidth: number } | null;
        return {
          bar: [element.scrollWidth, element.clientWidth],
          list: [list?.scrollWidth, list?.clientWidth],
        };
      },
    );
    expect(sizes.bar[0], "the jobs bar scrolls sideways").toBeLessThanOrEqual(sizes.bar[1] ?? 0);
    expect(sizes.list[0], "the chips overflow").toBeLessThanOrEqual(sizes.list[1] ?? 0);
  }

  /**
   * The chip's glyph targets as the owner confirmed them (the mockup's panel D): a point 15 px
   * inside the chip's start edge and one right at it hit the start glyph's button, the same at the
   * end for the X, and no point just outside the chip hits either.
   */
  async expectTargets(label: string, start: ChipButton, end: ChipButton): Promise<void> {
    const box = await this.chip(label).boundingBox();
    if (box === null) throw new Error(`The chip ${label} is not shown`);
    const middle = box.y + box.height / 2;
    const left = box.x;
    const right = box.x + box.width;
    const startName = start === "Start" ? `Start ${label} here` : `${start} ${label}`;
    const endName = `${end} ${label}`;
    for (const x of [left + 1, left + 15]) {
      expect(await this.#buttonAt({ x, y: middle }), `x ${x - left} from the start`).toBe(startName);
    }
    for (const x of [right - 1, right - 15]) {
      expect(await this.#buttonAt({ x, y: middle }), `x ${right - x} from the end`).toBe(endName);
    }
    const outside: Point[] = [
      { x: left - 1, y: middle },
      { x: right + 1, y: middle },
      { x: left + 15, y: box.y - 1 },
      { x: left + 15, y: box.y + box.height + 1 },
      { x: right - 15, y: box.y - 1 },
      { x: right - 15, y: box.y + box.height + 1 },
    ];
    for (const point of outside) {
      expect([startName, endName], `just outside the chip at ${point.x},${point.y}`).not.toContain(
        await this.#buttonAt(point),
      );
    }
  }

  /** Taps (touch) or clicks a point a given distance inside the chip's start edge. */
  async pressFromStart(label: string, inset: number, touch: boolean): Promise<void> {
    const box = await this.chip(label).boundingBox();
    if (box === null) throw new Error(`The chip ${label} is not shown`);
    const point = { x: box.x + inset, y: box.y + box.height / 2 };
    if (touch) await this.#page.touchscreen.tap(point.x, point.y);
    else await this.#page.mouse.click(point.x, point.y);
  }

  /** The accessible name of the button the page would hit at a point, or `null`. */
  async #buttonAt(point: Point): Promise<string | null> {
    return this.#page.evaluate<string | null>(
      `document.elementFromPoint(${point.x}, ${point.y})?.closest("button")?.getAttribute("aria-label") ?? null`,
    );
  }
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
