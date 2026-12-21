import { expect, type Locator, type Page } from "@playwright/test";
import type { JobsDrawer } from "./jobs-drawer.ts";

/**
 * Clipboard drafts (brief 11.5, owner decision 2026-12-20, MiXplorer style): Copy and Cut create a
 * job that has not started ("Copy · a.txt", "Move · 3 items"), waiting with the jobs until it is
 * started with its Start icon button (named "Start Copy · a.txt here": it pastes into the active
 * tab's folder; owner decision 2026-12-21) or discarded with its X. The jobs list lists them at the
 * top (the desktop's jobs panel, the phone's jobs sheet; the desktop's corner shows outcomes only,
 * owner decision 2026-12-21). In both layouts each also has a chip on the jobs bar (`JobsBar`),
 * whose All jobs button says "1 waiting to start".
 */
export class ClipboardDrafts {
  readonly #page: Page;
  readonly #jobs: JobsDrawer;

  constructor(page: Page, jobs: JobsDrawer) {
    this.#page = page;
    this.#jobs = jobs;
  }

  /** The jobs bar's All jobs button while drafts wait ("All jobs (1 waiting to start)"). */
  get waiting(): Locator {
    return this.#page.getByRole("button", { name: /^All jobs \(.*waiting to start/ });
  }

  /** Where the drafts are listed: the jobs panel or sheet. */
  get #list(): Locator {
    return this.#jobs.region;
  }

  /** Every draft shown: a card or row offering Start. */
  get #drafts(): Locator {
    return this.#list
      .getByRole("listitem")
      .filter({ has: this.#page.getByRole("button", { name: /^Start .+ here$/ }) });
  }

  /** A draft by what it holds, e.g. "Copy · a.txt" or "Copy · 2 items". */
  draft(title: string): Locator {
    return this.#list.getByRole("listitem", { name: title, exact: true });
  }

  /** Every button of the drafts shown (Start and the X of each). */
  get buttons(): Locator {
    return this.#drafts.getByRole("button");
  }

  /**
   * The drafts waiting, newest first, by what they hold; each says "Not started". On a phone the
   * jobs sheet opens for the check and closes again.
   */
  async expectDrafts(titles: readonly string[]): Promise<void> {
    if (titles.length === 0) {
      await expect(this.waiting).toHaveCount(0);
      await expect(this.#drafts).toHaveCount(0);
      return;
    }
    await expect(this.waiting).toHaveAccessibleName(
      new RegExp(`(\\(|, )${titles.length} waiting to start[,)]`),
    );
    await this.#shown(async () => {
      await expect
        .poll(() =>
          this.#drafts.evaluateAll((elements: { getAttribute(name: string): string | null }[]) =>
            elements.map((element) => element.getAttribute("aria-label")),
          ),
        )
        .toEqual([...titles]);
      for (const title of titles) await expect(this.draft(title)).toContainText("Not started");
    });
  }

  /** The jobs sheet stays open (a phone): for checks of its draft rows. */
  async openList(): Promise<void> {
    if (!(await this.#list.isVisible())) await this.#jobs.open();
  }

  /** Starts a draft with its Start icon button: it pastes into the folder of the active tab. */
  async start(title: string): Promise<void> {
    await this.#shown(() => this.startButton(title).click());
  }

  /** A draft's Start, an icon button (disabled where the draft cannot go). */
  startButton(title: string): Locator {
    return this.draft(title).getByRole("button", { name: `Start ${title} here`, exact: true });
  }

  /** Discards a draft with its X. */
  async discard(title: string): Promise<void> {
    await this.#shown(() =>
      this.draft(title)
        .getByRole("button", { name: `Discard ${title}`, exact: true })
        .click(),
    );
  }

  /**
   * Runs `act` where the drafts are listed, opening the jobs list for it and closing it again; the
   * element that had the focus before (a file list) gets it back, as if the list was never opened.
   */
  async #shown(act: () => Promise<void>): Promise<void> {
    await expect(this.#list.or(this.waiting)).not.toHaveCount(0);
    const opened = !(await this.#list.isVisible());
    const focused = await this.#page.evaluateHandle(
      () => (globalThis as unknown as { document: { activeElement: unknown } }).document.activeElement,
    );
    if (opened) await this.#jobs.open();
    await act();
    if (opened && (await this.#list.isVisible())) await this.#jobs.closeFromBar();
    if (opened) await focused.evaluate((element) => (element as { focus?: () => void } | null)?.focus?.());
    await focused.dispose();
  }

  /** The question "New clipboard" or "Add to existing" when copying while a draft exists. */
  get choice(): Locator {
    return this.#page.getByRole("dialog", { name: "Clipboard" });
  }

  async choose(answer: "New clipboard" | "Add to existing"): Promise<void> {
    await this.choice.getByRole("button", { name: answer }).click();
  }
}
