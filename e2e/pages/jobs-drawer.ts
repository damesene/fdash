import { expect, type Locator, type Page } from "@playwright/test";
import { type ChipButton, expectTileTargets } from "./jobs-bar.ts";

/**
 * The user's jobs list (brief 11.6, 11.7, 11.8): in every layout the jobs panel (a region "Jobs")
 * rising from the top of the jobs row, or of the status line(s) while the row is hidden, so the
 * jobs button at the end of the status line stays in view and toggles it (owner decisions
 * 2026-12-21); on a desktop pinnable with "Keep open", with the cards of the outcomes that need
 * the user above it ("Finished jobs": failures, plugin reports and plans; a job that ends well
 * shows so on its lingering chip instead). It opens from the jobs button, always there, or with
 * Alt+J. Its heading row ("Jobs" and "Clear finished" at the end) stays put while the jobs below
 * scroll. Each job is a row that looks like its chip (a list item named by its long label, the
 * same glyph buttons, the details on a second line), in two lists: "Pending", then "Finished".
 * "Clear finished" removes the done and cancelled jobs. The drafts themselves are `ClipboardDrafts`.
 */
export class JobsDrawer {
  readonly #page: Page;
  readonly region: Locator;

  constructor(page: Page) {
    this.#page = page;
    this.region = page.getByRole("region", { name: "Jobs", exact: true });
  }

  /** The jobs button of the status line ("All jobs", "Jobs"), named with its counts; always there. */
  get toggle(): Locator {
    return this.#page.getByRole("button", { name: /^(All jobs|Jobs)( \(|$)/ });
  }

  /** The jobs list never scrolls sideways: the panel, and each group's rows, fit its width. */
  async expectNoSidewaysScroll(): Promise<void> {
    await expect(this.region).toBeVisible();
    const lists = await this.region.getByRole("list").all();
    for (const area of [this.region, ...lists]) {
      const widths = await area.evaluate((element: { scrollWidth: number; clientWidth: number }) => ({
        scroll: element.scrollWidth,
        client: element.clientWidth,
      }));
      expect(widths.scroll, "the jobs list scrolls sideways").toBeLessThanOrEqual(widths.client);
    }
  }

  /** Shows the jobs with the jobs button of the status line. */
  async open(): Promise<void> {
    if (await this.region.isVisible()) return;
    await this.toggle.click();
    await expect(this.region).toBeVisible();
  }

  /** Hides the jobs again with the jobs key, Alt+J. */
  async close(): Promise<void> {
    await this.#page.keyboard.press("Alt+j");
    await expect(this.region).toBeHidden();
  }

  /**
   * Hides the jobs again with the jobs button of the status line, which stays in view and enabled
   * while the panel is open (also after a button in the list took the focus).
   */
  async closeFromBar(): Promise<void> {
    await expect(this.toggle).toBeVisible();
    await expect(this.toggle).toBeEnabled();
    await this.toggle.click();
    await expect(this.region).toBeHidden();
  }

  /** Hides the jobs again with Escape (an unpinned panel). */
  async closeWithEscape(): Promise<void> {
    await this.#page.keyboard.press("Escape");
    await expect(this.region).toBeHidden();
  }

  /** The "Jobs" heading of the heading row. */
  get heading(): Locator {
    return this.region.getByRole("heading", { name: "Jobs", exact: true });
  }

  /**
   * A job by its long label, e.g. `Copy "a.txt" to /work/dst` (the row and its chip show the short
   * one, "Copy · a.txt"); a draft waiting for Start, which has no target yet, by its short one.
   */
  job(label: string | RegExp): Locator {
    return this.region.getByRole("listitem", { name: label });
  }

  async expectStatus(label: string | RegExp, status: string): Promise<void> {
    await expect(this.job(label)).toContainText(status);
  }

  /**
   * A row's second line says when the job ran after its state (owner decision 2026-12-21), the
   * time alone for today in the browser's locale ("Done · 4:42 PM" in en-US); `status` is how the
   * state starts ("Failed" for "Failed: Permission denied.").
   */
  async expectRanToday(label: string | RegExp, status: string): Promise<void> {
    const escaped = status.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    await expect(this.job(label)).toContainText(new RegExp(`${escaped}[^·]* · \\d{1,2}:\\d{2}( [AP]M)?`));
  }

  /** The id of the job a row shows; a job that starts keeps it (owner decision 2026-12-21). */
  async jobId(label: string | RegExp): Promise<string> {
    const id = await this.job(label).getAttribute("data-job-id");
    if (id === null) throw new Error(`The row ${String(label)} names no job`);
    return id;
  }

  /** A job's action button; its accessible name names the job (`Cancel Copy "a.txt" to /work/dst`). */
  action(label: string, action: "Cancel" | "Retry" | "Remove" | "Answer" | "Report" | "Review"): Locator {
    return this.job(label).getByRole("button", { name: `${action} ${label}`, exact: true });
  }

  async run(
    label: string,
    action: "Cancel" | "Retry" | "Remove" | "Answer" | "Report" | "Review",
  ): Promise<void> {
    await this.action(label, action).click();
  }

  /**
   * The jobs of one label say these states, in any order (a retried job and its retry share the
   * label: "Failed: ...; retried" and "Done").
   */
  async expectStatuses(label: string, statuses: readonly RegExp[]): Promise<void> {
    const jobs = this.job(label);
    await expect(jobs).toHaveCount(statuses.length);
    for (const status of statuses) {
      await expect
        .poll(async () => (await jobs.allTextContents()).filter((text) => status.test(text)).length)
        .toBe(1);
    }
  }

  async expectGone(label: string): Promise<void> {
    await expect(this.job(label)).toBeHidden();
  }

  /** Nothing is pending: the jobs row is gone (after a lingering chip); the jobs button stays. */
  async expectNothingPending(): Promise<void> {
    await expect(this.#page.getByRole("region", { name: "Pending jobs", exact: true })).toHaveCount(0, {
      timeout: 10_000,
    });
    await expect(this.toggle).toBeVisible();
  }

  /** A row's glyph targets are its chip's: Start or Retry from its start edge, X from its end. */
  async expectRowTargets(label: string, start: ChipButton, end: ChipButton, minSize = 0): Promise<void> {
    await this.job(label).scrollIntoViewIfNeeded();
    const rows = this.region.getByRole("listitem");
    await expectTileTargets(this.#page, this.job(label), label, start, end, rows, minSize);
  }

  /** "Clear finished" at the top of the list: removes the done and cancelled jobs. */
  get clearFinished(): Locator {
    return this.region.getByRole("button", { name: "Clear finished", exact: true });
  }

  /** The rows of a group, top to bottom, by label; `[]`: the group is not shown. */
  async expectRows(group: "Pending" | "Finished", labels: readonly string[]): Promise<void> {
    const list = this.region.getByRole("list", { name: group, exact: true });
    if (labels.length === 0) {
      await expect(list).toHaveCount(0);
      return;
    }
    await expect
      .poll(() =>
        list
          .getByRole("listitem")
          .evaluateAll((elements: { getAttribute(name: string): string | null }[]) =>
            elements.map((element) => element.getAttribute("aria-label")),
          ),
      )
      .toEqual([...labels]);
  }

  /** All jobs names the list it opens (`aria-controls`) while the list is shown. */
  async expectToggleControlsDrawer(): Promise<void> {
    const id = await this.region.getAttribute("id");
    expect(id).not.toBeNull();
    await expect(this.toggle).toHaveAttribute("aria-controls", id ?? "");
  }

  /** The job a chip's label opened is the list's current row. */
  async expectCurrent(label: string): Promise<void> {
    await expect(this.job(label)).toHaveAttribute("aria-current", "true");
  }

  /** Pins the panel open ("Keep open"), or lets it close again. */
  async togglePin(): Promise<void> {
    await this.region.getByRole("button", { name: "Keep open", exact: true }).click();
  }

  /**
   * The panel rises from the top of the jobs row, or of the status lines while the row is hidden
   * (owner decision 2026-12-21): its bottom edge there, so it covers no status line, and its
   * right edge at the window's right edge (not a centred dialog).
   */
  async expectPanelAtCorner(): Promise<void> {
    const panel = await this.#panelAboveStatusLines(["Left panel status", "Right panel status", "Messages"]);
    const width = this.#page.viewportSize()?.width ?? 0;
    expect(width - (panel.x + panel.width)).toBeLessThan(16);
    // Not centred: its left edge stays right of the window's middle on a wide window.
    expect(panel.x * 2).toBeGreaterThan(width - panel.width);
  }

  /**
   * On a phone the panel rises from the top of the jobs row, or of the status line while the row
   * is hidden (owner decision 2026-12-21), across the screen's width less a small margin, so the
   * status line and its Jobs button stay in view and enabled.
   */
  async expectPanelAboveStatusLine(): Promise<void> {
    const panel = await this.#panelAboveStatusLines([/^(Left|Right) panel status$/, "Messages"]);
    const width = this.#page.viewportSize()?.width ?? 0;
    expect(panel.x, "a small margin at the left").toBeLessThanOrEqual(9);
    expect(width - (panel.x + panel.width), "a small margin at the right").toBeLessThanOrEqual(9);
    await expect(this.toggle).toBeInViewport({ ratio: 1 });
    await expect(this.toggle).toBeEnabled();
  }

  /** The panel is at most this share of the window's height high (about 60 %, owner decision 2026-12-21). */
  async expectHeightAtMost(share: number): Promise<void> {
    const panel = await this.#panel();
    const height = this.#page.viewportSize()?.height ?? 0;
    expect(panel.height, "the panel's height").toBeLessThanOrEqual(height * share + 1);
  }

  /**
   * "Clear finished" lies on the heading row: in the same vertical band as the "Jobs" heading
   * and at the row's right end (followed only by the desktop's "Keep open"), not on a row of its
   * own.
   */
  async expectClearFinishedOnHeadingRow(): Promise<void> {
    const heading = await this.heading.boundingBox();
    const clear = await this.clearFinished.boundingBox();
    const panel = await this.#panel();
    if (heading === null || clear === null) throw new Error("The heading row is not shown");
    const middle = (box: { y: number; height: number }) => box.y + box.height / 2;
    expect(Math.abs(middle(clear) - middle(heading)), "the same vertical band").toBeLessThan(
      Math.max(clear.height, heading.height) / 2,
    );
    expect(clear.x, "after the heading").toBeGreaterThan(heading.x);
    const pin = this.region.getByRole("button", { name: "Keep open", exact: true });
    const end = (await pin.isVisible()) ? await pin.boundingBox() : clear;
    if (end === null) throw new Error("The heading row's last control is not shown");
    expect(Math.abs(middle(end) - middle(heading)), "the pin on the same row").toBeLessThan(
      Math.max(end.height, heading.height) / 2,
    );
    expect(end.x, "the pin follows Clear finished").toBeGreaterThanOrEqual(clear.x);
    expect(panel.x + panel.width - (end.x + end.width), "at the row's right end").toBeLessThan(24);
  }

  /**
   * Scrolling the list to `last` (a row out of view at the bottom) moves the rows but keeps the
   * heading row ("Jobs" and "Clear finished") where it was.
   */
  async expectHeadingStaysWhileScrolling(first: string, last: string): Promise<void> {
    const heading = await this.heading.boundingBox();
    const clear = await this.clearFinished.boundingBox();
    const rowBefore = await this.job(first).boundingBox();
    await expect(this.job(last)).not.toBeInViewport({ ratio: 1 });
    await this.job(last).scrollIntoViewIfNeeded();
    await expect(this.job(last)).toBeInViewport({ ratio: 1 });
    const rowAfter = await this.job(first).boundingBox();
    expect(rowAfter?.y ?? 0, "the rows scrolled").toBeLessThan((rowBefore?.y ?? 0) - 10);
    expect(await this.heading.boundingBox(), "the heading stays put").toEqual(heading);
    expect(await this.clearFinished.boundingBox(), "Clear finished stays put").toEqual(clear);
    await expect(this.heading).toBeInViewport({ ratio: 1 });
    await expect(this.clearFinished).toBeInViewport({ ratio: 1 });
  }

  async #panel(): Promise<{ x: number; y: number; width: number; height: number }> {
    const panel = await this.region.boundingBox();
    if (panel === null) throw new Error("The jobs panel is not shown");
    return panel;
  }

  /** The panel's box; its bottom edge at the top of the jobs row or status lines, covering none. */
  async #panelAboveStatusLines(
    lines: readonly (string | RegExp)[],
  ): Promise<{ x: number; y: number; width: number; height: number }> {
    const panel = await this.#panel();
    const top = await this.#rowOrStatusTop();
    const bottom = panel.y + panel.height;
    expect(bottom, "the panel's bottom at or above the jobs row or status lines").toBeLessThanOrEqual(
      top + 1,
    );
    expect(top - bottom, "the panel rises from there").toBeLessThan(4);
    for (const name of lines) {
      const line = await this.#page.getByRole("status", { name, exact: true }).boundingBox();
      if (line === null) throw new Error(`The status line ${String(name)} is not shown`);
      expect(bottom, `covers no status line (${name})`).toBeLessThanOrEqual(line.y + 1);
    }
    return panel;
  }

  /** The top of the jobs row while it is shown, else of the status lines (the jobs button's top). */
  async #rowOrStatusTop(): Promise<number> {
    const row = this.#page.getByRole("region", { name: "Pending jobs", exact: true });
    const box = await ((await row.isVisible()) ? row : this.toggle).boundingBox();
    if (box === null) throw new Error("Neither the jobs row nor the status lines are shown");
    // The status line's border sits above the button.
    return (await row.isVisible()) ? box.y : box.y - 1;
  }

  /** The outcome cards above the jobs bar (desktop): failures, plugin reports and plans. */
  get cards(): Locator {
    return this.#page.getByRole("region", { name: "Finished jobs", exact: true });
  }

  card(label: string): Locator {
    return this.cards.getByRole("listitem", { name: label, exact: true });
  }

  /** A card is shown at the bottom right, above the jobs row (or the status lines). */
  async expectCardAtCorner(label: string): Promise<void> {
    await expect(this.card(label)).toBeVisible();
    const card = await this.card(label).boundingBox();
    const top = await this.#rowOrStatusTop();
    const width = this.#page.viewportSize()?.width ?? 0;
    expect((card?.y ?? 0) + (card?.height ?? 0)).toBeLessThanOrEqual(top + 1);
    expect(width - ((card?.x ?? 0) + (card?.width ?? 0))).toBeLessThan(24);
  }

  async dismissCard(label: string): Promise<void> {
    await this.card(label)
      .getByRole("button", { name: `Dismiss ${label}`, exact: true })
      .click();
    await expect(this.card(label)).toBeHidden();
  }
}
