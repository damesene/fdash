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

  /** A job by its label, e.g. `Copy "a.txt" to work:/dst`. */
  job(label: string | RegExp): Locator {
    return this.region.getByRole("listitem", { name: label });
  }

  async expectStatus(label: string | RegExp, status: string): Promise<void> {
    await expect(this.job(label)).toContainText(status);
  }

  async run(label: string | RegExp, action: "Cancel" | "Resume" | "Remove" | "Answer"): Promise<void> {
    await this.job(label).getByRole("button", { name: action }).click();
  }
}
