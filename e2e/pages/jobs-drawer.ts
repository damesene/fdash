import { expect, type Locator, type Page } from "@playwright/test";
import { type ChipButton, expectTileTargets } from "./jobs-bar.ts";

/**
 * The user's jobs list (brief 11.8): with a mouse the jobs panel rising from the jobs bar above the
 * function keys (a region "Jobs", pinnable with "Keep open") and the cards of the outcomes that need
 * the user above it ("Finished jobs": failures, plugin reports and plans; a job that ends well shows
 * so on its lingering chip instead); on a phone the jobs as a sheet. Both open from the jobs bar's
 * "All jobs" button while something is pending (`JobsBar`, owner decision 2026-12-21, which
 * replaced the corner indicator, the phone's progress strip and the header's jobs button), or with
 * Alt+J. Each job is a row that looks like its chip (a list item named by its label, the same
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

  /** The jobs bar's "All jobs" button, named with its counts; shown while something is pending. */
  get toggle(): Locator {
    return this.#page
      .getByRole("region", { name: "Pending jobs", exact: true })
      .getByRole("button", { name: /^All jobs/ });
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

  /** Shows the jobs: All jobs on the jobs bar, else (nothing pending) Alt+J. */
  async open(): Promise<void> {
    if (await this.region.isVisible()) return;
    // The bar leaves when its last job finishes, possibly between the check and the click; Alt+J
    // opens the list then.
    const clicked =
      (await this.toggle.isVisible()) &&
      (await this.toggle.click({ timeout: 2_000 }).then(
        () => true,
        () => false,
      ));
    if (!clicked) await this.#page.keyboard.press("Alt+j");
    await expect(this.region).toBeVisible();
  }

  /** Hides the jobs again: Escape closes the phone's sheet, Alt+J the corner panel. */
  async close(): Promise<void> {
    await this.#page.keyboard.press((await this.sheet.isVisible()) ? "Escape" : "Alt+j");
    await expect(this.region).toBeHidden();
  }

  /**
   * Hides the jobs again after a button in the list took the focus: Escape closes the phone's
   * sheet, All jobs the desktop's panel (Alt+J while the bar is gone).
   */
  async closeFromBar(): Promise<void> {
    if (await this.sheet.isVisible()) {
      await this.#page.keyboard.press("Escape");
      await expect(this.region).toBeHidden();
      return;
    }
    // The bar leaves when its last job goes (a discarded draft), possibly between the check and
    // the click; Alt+J closes the panel then, unless it already closed with the bar.
    const clicked =
      (await this.toggle.isVisible()) &&
      (await this.toggle.click({ timeout: 2_000 }).then(
        () => true,
        () => false,
      ));
    if (!clicked && (await this.region.isVisible())) await this.#page.keyboard.press("Alt+j");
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

  /** Nothing is pending: the jobs bar and its All jobs button are gone (after a lingering chip). */
  async expectNothingPending(): Promise<void> {
    await expect(this.toggle).toHaveCount(0, { timeout: 10_000 });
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
   * The panel rises from the jobs bar: its bottom edge on the bar's top edge and its right edge at
   * the window's right edge (not a centred dialog).
   */
  async expectPanelAtCorner(): Promise<void> {
    const panel = await this.region.boundingBox();
    const indicator = await (await this.#barOrKeys()).boundingBox();
    const width = this.#page.viewportSize()?.width ?? 0;
    expect(panel).not.toBeNull();
    expect(Math.abs((panel?.y ?? 0) + (panel?.height ?? 0) - (indicator?.y ?? 0))).toBeLessThan(16);
    expect(width - ((panel?.x ?? 0) + (panel?.width ?? 0))).toBeLessThan(16);
    // Not centred: its left edge stays right of the window's middle on a wide window.
    expect((panel?.x ?? 0) * 2).toBeGreaterThan(width - (panel?.width ?? 0));
  }

  /** The jobs bar while it is shown, else the function keys it would sit on. */
  async #barOrKeys(): Promise<Locator> {
    const bar = this.#page.getByRole("region", { name: "Pending jobs", exact: true });
    return (await bar.isVisible()) ? bar : this.#page.getByRole("toolbar", { name: "Function keys" });
  }

  /** The outcome cards above the jobs bar (desktop): failures, plugin reports and plans. */
  get cards(): Locator {
    return this.#page.getByRole("region", { name: "Finished jobs", exact: true });
  }

  card(label: string): Locator {
    return this.cards.getByRole("listitem", { name: label, exact: true });
  }

  /** A card is shown at the bottom right, above the jobs bar (or the function keys). */
  async expectCardAtCorner(label: string): Promise<void> {
    await expect(this.card(label)).toBeVisible();
    const card = await this.card(label).boundingBox();
    const indicator = await (await this.#barOrKeys()).boundingBox();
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

  /** The jobs as a phone shows them: a sheet named "Jobs". */
  get sheet(): Locator {
    return this.#page.getByRole("dialog", { name: "Jobs", exact: true });
  }
}
