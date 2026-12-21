import { expect, type Locator, type Page } from "@playwright/test";
import { type ChipButton, expectTileTargets } from "./jobs-bar.ts";

/**
 * The user's jobs list (brief 11.8): with a mouse the jobs panel rising from the top of the jobs
 * row, or of the status lines while the row is hidden (a region "Jobs", pinnable with "Keep
 * open"), and the cards of the outcomes that need the user above it ("Finished jobs": failures,
 * plugin reports and plans; a job that ends well shows so on its lingering chip instead); on a
 * phone the jobs as a sheet. Both open from the jobs button at the end of the status line, always
 * there (owner decisions 2026-12-21), or with Alt+J. Each job is a row that looks like its chip (a list item named by its long label, the same
 * glyph buttons, the details on a second line), in two lists: "Pending", then "Finished". "Clear
 * finished" removes the done and cancelled jobs. The drafts themselves are `ClipboardDrafts`.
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

  /** The jobs list never scrolls sideways (the corner panel, the phone's sheet): content fits. */
  async expectNoSidewaysScroll(): Promise<void> {
    await expect(this.region).toBeVisible();
    const areas = [this.region, ...((await this.sheet.isVisible()) ? [this.sheet] : [])];
    for (const area of areas) {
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

  /** Hides the jobs again: Escape closes the phone's sheet, Alt+J the corner panel. */
  async close(): Promise<void> {
    await this.#page.keyboard.press((await this.sheet.isVisible()) ? "Escape" : "Alt+j");
    await expect(this.region).toBeHidden();
  }

  /**
   * Hides the jobs again after a button in the list took the focus: Escape closes the phone's
   * sheet, the jobs button the desktop's panel.
   */
  async closeFromBar(): Promise<void> {
    if (await this.sheet.isVisible()) await this.#page.keyboard.press("Escape");
    else await this.toggle.click();
    await expect(this.region).toBeHidden();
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
  async expectRowTargets(label: string, start: ChipButton, end: ChipButton): Promise<void> {
    await this.job(label).scrollIntoViewIfNeeded();
    await expectTileTargets(this.#page, this.job(label), label, start, end);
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
    const panel = await this.region.boundingBox();
    const top = await this.#rowOrStatusTop();
    const width = this.#page.viewportSize()?.width ?? 0;
    if (panel === null) throw new Error("The jobs panel is not shown");
    const bottom = panel.y + panel.height;
    expect(bottom, "the panel's bottom at or above the jobs row or status lines").toBeLessThanOrEqual(
      top + 1,
    );
    expect(top - bottom, "the panel rises from there").toBeLessThan(4);
    for (const name of ["Left panel status", "Right panel status", "Messages"]) {
      const line = await this.#page.getByRole("status", { name, exact: true }).boundingBox();
      expect(bottom, `covers no status line (${name})`).toBeLessThanOrEqual((line?.y ?? 0) + 1);
    }
    expect(width - (panel.x + panel.width)).toBeLessThan(16);
    // Not centred: its left edge stays right of the window's middle on a wide window.
    expect(panel.x * 2).toBeGreaterThan(width - panel.width);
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

  /** The jobs as a phone shows them: a sheet named "Jobs". */
  get sheet(): Locator {
    return this.#page.getByRole("dialog", { name: "Jobs", exact: true });
  }
}
