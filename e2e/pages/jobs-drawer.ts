import { expect, type Locator, type Page } from "@playwright/test";

/** The jobs drawer and its toggle in the header (brief 11.8). */
export class JobsDrawer {
  readonly #page: Page;
  readonly region: Locator;

  constructor(page: Page) {
    this.#page = page;
    this.region = page.getByRole("region", { name: "Jobs" });
  }

  get toggle(): Locator {
    return this.#page.getByRole("banner").getByRole("button", { name: /^Jobs/ });
  }

  async open(): Promise<void> {
    if ((await this.toggle.getAttribute("aria-expanded")) !== "true") await this.toggle.click();
    await expect(this.region).toBeVisible();
  }

  /** A job by its label, e.g. `Copy "a.txt" to /work/dst`. */
  job(label: string | RegExp): Locator {
    return this.region.getByRole("listitem", { name: label });
  }

  async expectStatus(label: string | RegExp, status: string): Promise<void> {
    await expect(this.job(label)).toContainText(status);
  }

  /** A job's action button; its accessible name names the job (`Cancel Copy "a.txt" to /work/dst`). */
  action(label: string, action: "Cancel" | "Resume" | "Remove" | "Answer"): Locator {
    return this.job(label).getByRole("button", { name: `${action} ${label}`, exact: true });
  }

  async run(label: string, action: "Cancel" | "Resume" | "Remove" | "Answer"): Promise<void> {
    await this.action(label, action).click();
  }

  async expectGone(label: string): Promise<void> {
    await expect(this.job(label)).toBeHidden();
  }

  /** The toggle says how many jobs are active (queued, running or waiting), e.g. "Jobs (1 active)". */
  async expectActiveCount(count: number): Promise<void> {
    await expect(this.toggle).toHaveAccessibleName(count === 0 ? "Jobs" : `Jobs (${count} active)`);
  }

  /** The toggle names the drawer it opens (`aria-controls`) while the drawer is shown. */
  async expectToggleControlsDrawer(): Promise<void> {
    const id = await this.region.getAttribute("id");
    expect(id).not.toBeNull();
    await expect(this.toggle).toHaveAttribute("aria-controls", id ?? "");
  }
}
