import { expect, type Locator, type Page } from "@playwright/test";

/**
 * The user's jobs (brief 11.8, owner decision 2026-12-20). With a mouse: the jobs indicator in the
 * bottom-right corner (named "Jobs", "Jobs, 2 running" or "Jobs, 2 running, 40 %"), the jobs panel
 * rising from it (a region "Jobs", pinnable with "Keep open") and the cards of the user's jobs above
 * it ("Job progress"). On a phone: a progress strip above the action bar while jobs run or clipboard
 * drafts wait ("Jobs, 1 waiting to paste"), opening the jobs as a sheet. In both layouts, while the
 * jobs list holds something that runs, waits or failed, the header has a jobs button named with its
 * counts ("Jobs (1 running, 1 failed)", owner decision 2026-12-21). The drafts themselves are
 * `ClipboardDrafts`.
 */
export class JobsDrawer {
  readonly #page: Page;
  readonly region: Locator;

  constructor(page: Page) {
    this.#page = page;
    this.region = page.getByRole("region", { name: "Jobs", exact: true });
  }

  /** The indicator in the corner, or the phone's progress strip while jobs run or drafts wait. */
  get toggle(): Locator {
    return this.#page.getByRole("button", {
      name: /^Jobs(, \d+ running(, \d+ %)?)?(, \d+ waiting to paste)?$/,
    });
  }

  /** The header's jobs button, named with its counts ("Jobs (2 running, 1 failed)"). */
  get headerButton(): Locator {
    return this.#page.getByRole("banner").getByRole("button", { name: /^Jobs \(.+\)$/ });
  }

  /**
   * The header's jobs button says what is there, e.g. "1 running, 1 failed", and draws the counts
   * (what runs, is queued or waits; then the failed ones); `null`: no button (nothing there).
   */
  async expectHeaderButton(counts: string | null, badges: readonly string[] = []): Promise<void> {
    if (counts === null) {
      await expect(this.headerButton).toHaveCount(0);
      return;
    }
    await expect(this.headerButton).toHaveAccessibleName(`Jobs (${counts})`);
    await expect(this.headerButton.getByTestId("count-badge")).toHaveText([...badges]);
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

  /** Shows the jobs: the indicator or the strip, else (a phone with nothing running) Alt+J. */
  async open(): Promise<void> {
    if (await this.region.isVisible()) return;
    if (await this.toggle.isVisible()) await this.toggle.click();
    else await this.#page.keyboard.press("Alt+j");
    await expect(this.region).toBeVisible();
  }

  /** Hides the jobs again: Escape closes the phone's sheet, Alt+J the corner panel. */
  async close(): Promise<void> {
    await this.#page.keyboard.press((await this.sheet.isVisible()) ? "Escape" : "Alt+j");
    await expect(this.region).toBeHidden();
  }

  /** A job by its label, e.g. `Copy "a.txt" to /work/dst`. */
  job(label: string | RegExp): Locator {
    return this.region.getByRole("listitem", { name: label });
  }

  async expectStatus(label: string | RegExp, status: string): Promise<void> {
    await expect(this.job(label)).toContainText(status);
  }

  /** A job's action button; its accessible name names the job (`Cancel Copy "a.txt" to /work/dst`). */
  action(label: string, action: "Cancel" | "Resume" | "Remove" | "Answer" | "Report" | "Review"): Locator {
    return this.job(label).getByRole("button", { name: `${action} ${label}`, exact: true });
  }

  async run(
    label: string,
    action: "Cancel" | "Resume" | "Remove" | "Answer" | "Report" | "Review",
  ): Promise<void> {
    await this.action(label, action).click();
  }

  async expectGone(label: string): Promise<void> {
    await expect(this.job(label)).toBeHidden();
  }

  /**
   * The indicator says how many jobs are active (queued, running or waiting), e.g. "Jobs, 1
   * running"; clipboard drafts waiting to be pasted are counted apart, after them.
   */
  async expectActiveCount(count: number): Promise<void> {
    if (count === 0) await expect(this.toggle).toHaveAccessibleName("Jobs");
    else
      await expect(this.toggle).toHaveAccessibleName(
        new RegExp(`^Jobs, ${count} running(, \\d+ %)?(, \\d+ waiting to paste)?$`),
      );
  }

  /** The indicator names the panel it opens (`aria-controls`) while the panel is shown. */
  async expectToggleControlsDrawer(): Promise<void> {
    const id = await this.region.getAttribute("id");
    expect(id).not.toBeNull();
    await expect(this.toggle).toHaveAttribute("aria-controls", id ?? "");
  }

  /** Pins the panel open ("Keep open"), or lets it close again. */
  async togglePin(): Promise<void> {
    await this.region.getByRole("button", { name: "Keep open", exact: true }).click();
  }

  /**
   * The panel rises from the indicator: its bottom edge on the indicator's top edge and its right
   * edge at the window's right edge (not a centred dialog).
   */
  async expectPanelAtCorner(): Promise<void> {
    const panel = await this.region.boundingBox();
    const indicator = await this.toggle.boundingBox();
    const width = this.#page.viewportSize()?.width ?? 0;
    expect(panel).not.toBeNull();
    expect(Math.abs((panel?.y ?? 0) + (panel?.height ?? 0) - (indicator?.y ?? 0))).toBeLessThan(16);
    expect(width - ((panel?.x ?? 0) + (panel?.width ?? 0))).toBeLessThan(16);
    // Not centred: its left edge stays right of the window's middle on a wide window.
    expect((panel?.x ?? 0) * 2).toBeGreaterThan(width - (panel?.width ?? 0));
  }

  /** The cards of the user's jobs above the indicator. */
  get cards(): Locator {
    return this.#page.getByRole("region", { name: "Job progress", exact: true });
  }

  card(label: string): Locator {
    return this.cards.getByRole("listitem", { name: label, exact: true });
  }

  /** A card is shown at the bottom right, above the indicator. */
  async expectCardAtCorner(label: string): Promise<void> {
    await expect(this.card(label)).toBeVisible();
    const card = await this.card(label).boundingBox();
    const indicator = await this.toggle.boundingBox();
    const width = this.#page.viewportSize()?.width ?? 0;
    expect((card?.y ?? 0) + (card?.height ?? 0)).toBeLessThanOrEqual(indicator?.y ?? 0);
    expect(width - ((card?.x ?? 0) + (card?.width ?? 0))).toBeLessThan(24);
  }

  async dismissCard(label: string): Promise<void> {
    await this.card(label)
      .getByRole("button", { name: `Dismiss ${label}`, exact: true })
      .click();
    await expect(this.card(label)).toBeHidden();
  }

  /** The phone's progress strip above the action bar ("Jobs, 1 running"). */
  get strip(): Locator {
    return this.toggle;
  }

  /** The jobs as a phone shows them: a sheet named "Jobs". */
  get sheet(): Locator {
    return this.#page.getByRole("dialog", { name: "Jobs", exact: true });
  }
}
