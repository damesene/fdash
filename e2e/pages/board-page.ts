import { expect, type FrameLocator, type Locator, type Page } from "@playwright/test";

/** The page "Board" of the test plugin `e2e-board` in a tab of its own (ADR-0038). */
export class BoardPage {
  readonly #page: Page;

  constructor(page: Page) {
    this.#page = page;
  }

  get region(): Locator {
    return this.#page.getByRole("region", { name: "Board", exact: true });
  }

  get #content(): FrameLocator {
    return this.page.contentFrame();
  }

  async expectOpen(): Promise<void> {
    await expect(this.region).toBeVisible();
    await expect(this.#content.getByRole("heading", { name: "Board" })).toBeVisible();
  }

  async expectHidden(): Promise<void> {
    await expect(this.region).toBeHidden();
  }

  /** The files it was opened with. */
  async expectFiles(names: readonly string[]): Promise<void> {
    await expect(this.#content.getByRole("list", { name: "Files" }).getByRole("listitem")).toHaveText([
      ...names,
    ]);
  }

  /** The page, for a drag that ends on it. */
  get page(): Locator {
    return this.#page.getByTestId("viewer-page").filter({ visible: true });
  }

  /** What `init` said: `files` is their number, or "unknown" when fdash does not have them any more. */
  async expectStarted(files: number | "unknown", saved: number): Promise<void> {
    await expect(this.#content.getByRole("status", { name: "Start" })).toHaveText(
      `tab, files ${files}, saved ${saved}`,
    );
  }

  /** Saves its state, one higher than the last. */
  async save(): Promise<void> {
    await this.#content.getByRole("button", { name: "Save" }).click();
    await expect(this.#content.getByRole("note")).toHaveText("answered");
  }

  /** Asks for the content of its first file; fdash answers with `code`. */
  async expectReadRefused(code: string): Promise<void> {
    await this.#content.getByRole("button", { name: "Read" }).click();
    await this.expectCallRefused(code);
  }

  /** Starts a task of its plugin: one that proposes a folder beside its first file, or one that fails. */
  async startTask(task: "Propose" | "Fail"): Promise<void> {
    await this.#content.getByRole("button", { name: task }).click();
  }

  /** Runs a command of its plugin that opens a form: at once, or by itself when a task has ended. */
  async ask(when: "Ask" | "Ask later" = "Ask"): Promise<void> {
    await this.#content.getByRole("button", { name: when, exact: true }).click();
  }

  /** fdash refused its last call with `code`. */
  async expectCallRefused(code: string): Promise<void> {
    await expect(this.#content.getByRole("note")).toHaveText(code);
  }

  /** The jobs of its plugin it heard of, in the order they came, each with its last state. */
  async expectJobs(jobs: readonly string[]): Promise<void> {
    await expect(this.#content.getByRole("list", { name: "Jobs" }).getByRole("listitem")).toHaveText([
      ...jobs,
    ]);
  }

  async expectFocused(): Promise<void> {
    await expect(this.page).toBeFocused();
  }

  /** A button in the page. */
  button(name: string): Locator {
    return this.#content.getByRole("button", { name, exact: true });
  }

  async press(key: string): Promise<void> {
    await this.#content.getByRole("main").press(key);
  }

  async expectEscapes(count: number): Promise<void> {
    await expect(this.#content.getByLabel("Escapes")).toHaveText(String(count));
  }

  /** The page's name in its header, outside the page. */
  get heading(): Locator {
    return this.region.getByRole("heading", { name: "Board", exact: true });
  }

  /** Where Tab leads past the page's last control: the button in its header. */
  get headerEnd(): Locator {
    return this.region.getByRole("button", { name: "Move to a new window", exact: true });
  }

  /** The header has these buttons and none that closes the page: that is the X of its tab. */
  async expectHeaderButtons(labels: readonly string[]): Promise<void> {
    await expect(this.heading).toBeVisible();
    await expect(this.region.getByRole("button")).toHaveCount(labels.length);
    for (const name of labels)
      await expect(this.region.getByRole("button", { name, exact: true })).toBeVisible();
  }

  /** Closes the page with the X of its tab, which only the strip has. */
  async close(): Promise<void> {
    await this.#page
      // Hidden from assistive technology (a tab list holds only tabs, m6-accessibility item 18).
      .getByRole("button", { name: "Close Board", exact: true, includeHidden: true })
      .filter({ visible: true })
      .click();
  }

  /** In place of the page stands why it cannot be shown. */
  async expectMissing(): Promise<void> {
    await expect(this.region).toContainText("This page cannot be shown");
    await expect(this.page).toHaveCount(0);
  }
}
