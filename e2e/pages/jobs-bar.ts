import { expect, type Locator, type Page } from "@playwright/test";
import { type Box, boxOf, expectEmbeddedTarget } from "./embedded-targets.ts";

/**
 * A chip's glyph button by the verb its accessible name starts with: Start or Answer at its start
 * (or a feature module's job action there), Cancel, Discard or Remove (the X) at its end.
 */
export type ChipButton = string;

/** A point on the page in CSS pixels. */
interface Point {
  readonly x: number;
  readonly y: number;
}

/**
 * How long a non-empty `expectChips` may wait for a finished job's chip to leave: it lingers 3 s
 * (`JOB_CHIP_LINGER_MS`), plus slack.
 */
const LINGER_TIMEOUT = 10_000;

/** The jobs button of the status line: "All jobs (1 running)" on a desktop, "Jobs (...)" on a phone. */
const JOBS_BUTTON = /^(All jobs|Jobs)( \(|$)/;

/**
 * The jobs row (owner decisions 2026-12-21): a region "Pending jobs" above the status lines while
 * something is not finished (across both panels on a desktop), with a chip per job, newest on the
 * left: it shows the job's short label ("Copy · a.txt") and is a list item named by the long one
 * (`Copy "a.txt" to /work/dst`; a draft waiting for Start, without a target yet, by the short one). The jobs button ("All jobs" on a desktop, "Jobs" on a
 * phone, named with its counts) sits at the end of the status line, always there.
 * A job that ends well keeps its chip for 3 s in its final state ("<label>: Done", filled), then
 * the chip leaves.
 * A chip's Start or Answer (or a module's job action) sits at its start, its X (Cancel, Discard,
 * Remove) at its end; each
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

  /** The jobs button at the end of the status line, named with its counts; always there. */
  get all(): Locator {
    return this.#page.getByRole("button", { name: JOBS_BUTTON });
  }

  chip(label: string): Locator {
    return this.region.getByRole("listitem", { name: label, exact: true });
  }

  /**
   * The jobs of the chips shown, left to right (each chip carries its job's id): a waiting job
   * that starts keeps its chip and id (owner decision 2026-12-21).
   */
  async chipJobIds(): Promise<string[]> {
    const chips = this.region.getByRole("listitem");
    return chips.evaluateAll((elements: { getAttribute(name: string): string | null }[]) =>
      elements.map((element) => element.getAttribute("data-job-id") ?? ""),
    );
  }

  /** The id of the job a chip shows (by its accessible name). */
  async jobId(label: string): Promise<string> {
    const id = await this.chip(label).getAttribute("data-job-id");
    if (id === null) throw new Error(`The chip ${label} names no job`);
    return id;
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

  /**
   * A chip of a job that ended well and lingers: its fill is full and its name says "Done". With a
   * stopped clock, `tick` moves it on in small steps meanwhile, so the page handles the job's
   * events (its updates wait on timers) and the chip is seen within a step of finishing. `note`:
   * what the job left undone ("1 skipped"), in the name and shown on the chip.
   */
  async expectDone(label: string, tick?: () => Promise<void>, note?: string): Promise<void> {
    const name = note === undefined ? `${label}: Done` : `${label}: Done, ${note}`;
    if (tick === undefined) await expect(this.details(label)).toHaveAccessibleName(name);
    else {
      await expect
        .poll(async () => {
          await tick();
          const details = this.chip(label).getByRole("button", { name, exact: true });
          return details.count();
        })
        .toBe(1);
    }
    await expect(this.progress(label)).toHaveAttribute("aria-valuenow", "100");
    if (note !== undefined) await expect(this.details(label)).toContainText(note);
  }

  /** A running chip's progress (its background fill). */
  progress(label: string): Locator {
    return this.chip(label).getByRole("progressbar", { name: `Progress of ${label}`, exact: true });
  }

  /**
   * The chips shown, left to right; `[]`: the bar is hidden. A finished job's chip may linger a
   * moment first (3 s, `JOB_CHIP_LINGER_MS`): the page's clock moves on a second on each look, so
   * lingering chips leave without waiting for real time (in CI a lingering chip once outlived
   * 10 s of real waiting); a chip that stays (waiting, running, failed) is not timed.
   */
  async expectChips(labels: readonly string[]): Promise<void> {
    if (labels.length === 0) {
      await expect
        .poll(
          async () => {
            await this.#page.clock.runFor(1000);
            return this.region.count();
          },
          { timeout: LINGER_TIMEOUT },
        )
        .toBe(0);
      return;
    }
    await expect
      .poll(
        async () => {
          await this.#page.clock.runFor(1000);
          return this.region
            .getByRole("listitem")
            .evaluateAll((elements: { getAttribute(name: string): string | null }[]) =>
              elements.map((element) => element.getAttribute("aria-label")),
            );
        },
        { timeout: LINGER_TIMEOUT },
      )
      .toEqual([...labels]);
  }

  /** The jobs button says what is there ("1 running, 1 failed") and draws the counts. */
  async expectAll(counts: string, badges: readonly string[]): Promise<void> {
    await expect(this.all).toHaveAccessibleName(
      new RegExp(`^(All jobs|Jobs) \\(${escapeRegExp(counts)}\\)$`),
    );
    await expect(this.all.getByTestId("count-badge")).toHaveText([...badges]);
  }

  /** On a desktop the jobs row spans both panels: from the left panel's left edge to the right one's. */
  async expectAcrossPanels(): Promise<void> {
    const row = await this.region.boundingBox();
    const left = await this.#page.getByRole("region", { name: "Left panel", exact: true }).boundingBox();
    const right = await this.#page.getByRole("region", { name: "Right panel", exact: true }).boundingBox();
    if (row === null || left === null || right === null)
      throw new Error("The jobs row or a panel is not shown");
    expect(Math.abs(row.x - left.x), "starts at the left panel").toBeLessThanOrEqual(2);
    expect(
      Math.abs(row.x + row.width - (right.x + right.width)),
      "ends at the right panel",
    ).toBeLessThanOrEqual(2);
  }

  /**
   * The jobs button lies inside the status line (owner decision 2026-12-21): as high as the line
   * (its message region), wider than high with its word, and a press just above or below it does
   * not hit it.
   */
  async expectButtonInStatusLine(): Promise<void> {
    const button = await this.all.boundingBox();
    const line = await this.#page.getByRole("status", { name: "Messages", exact: true }).boundingBox();
    if (button === null || line === null) throw new Error("The jobs button or the status line is not shown");
    expect(Math.abs(button.y - line.y), "top on the line's top").toBeLessThanOrEqual(1);
    expect(
      Math.abs(button.y + button.height - (line.y + line.height)),
      "bottom on the line's",
    ).toBeLessThanOrEqual(1);
    expect(button.width, "wide with its word").toBeGreaterThan(button.height * 2);
    const x = button.x + button.width / 2;
    const name = await this.all.getAttribute("aria-label");
    for (const y of [button.y - 2, button.y + button.height + 2]) {
      expect(await buttonAt(this.#page, { x, y }), `a press at y ${y}`).not.toBe(name);
    }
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
   * The chip's glyph targets as the owner confirmed them (the mockup's panel D): see
   * {@link expectTileTargets}.
   */
  async expectTargets(label: string, start: ChipButton, end: ChipButton, minSize = 0): Promise<void> {
    await expectTileTargets(
      this.#page,
      this.chip(label),
      label,
      start,
      end,
      this.region.getByRole("listitem"),
      minSize,
    );
  }

  /** Taps (touch) or clicks a point a given distance inside the chip's start edge. */
  async pressFromStart(label: string, inset: number, touch: boolean): Promise<void> {
    const box = await this.chip(label).boundingBox();
    if (box === null) throw new Error(`The chip ${label} is not shown`);
    const point = { x: box.x + inset, y: box.y + box.height / 2 };
    if (touch) await this.#page.touchscreen.tap(point.x, point.y);
    else await this.#page.mouse.click(point.x, point.y);
  }
}

/** The accessible name of the button the page would hit at a point, or `null`. */
function buttonAt(page: Page, point: Point): Promise<string | null> {
  return page.evaluate<string | null>(
    `document.elementFromPoint(${point.x}, ${point.y})?.closest("button")?.getAttribute("aria-label") ?? null`,
  );
}

/**
 * A job tile's glyph targets (a chip of the jobs bar or a row of the jobs list, which share them;
 * owner decisions 2026-12-21): a point 15 px inside the tile's start edge and one right at it hit
 * the start glyph's button, the same at the end for the X, and no point just outside the tile hits
 * either.
 */
export async function expectTileTargets(
  page: Page,
  tile: Locator,
  label: string,
  start: ChipButton,
  end: ChipButton,
  tiles: Locator,
  minSize = 0,
): Promise<void> {
  const box = await tile.boundingBox();
  if (box === null) throw new Error(`The job ${label} is not shown`);
  const middle = box.y + box.height / 2;
  const left = box.x;
  const right = box.x + box.width;
  const startName = start === "Start" ? `Start ${label} here` : `${start} ${label}`;
  const endName = `${end} ${label}`;
  for (const x of [left + 1, left + 15]) {
    expect(await buttonAt(page, { x, y: middle }), `x ${x - left} from the start`).toBe(startName);
  }
  for (const x of [right - 1, right - 15]) {
    expect(await buttonAt(page, { x, y: middle }), `x ${right - x} from the end`).toBe(endName);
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
    expect([startName, endName], `just outside the tile at ${point.x},${point.y}`).not.toContain(
      await buttonAt(page, point),
    );
  }
  // Each target as large as designed (a finger on touch, `minSize`) where the tile allows, inside
  // the tile, clear of the neighbouring tiles and of the other button's target.
  const neighbours: Box[] = [];
  for (const other of await tiles.all()) {
    if ((await other.getAttribute("aria-label")) !== label) neighbours.push(await boxOf(other));
  }
  const first = await expectEmbeddedTarget(
    tile.getByRole("button", { name: startName, exact: true }),
    neighbours,
    minSize,
  );
  await expectEmbeddedTarget(
    tile.getByRole("button", { name: endName, exact: true }),
    [...neighbours, first.hit],
    minSize,
  );
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
