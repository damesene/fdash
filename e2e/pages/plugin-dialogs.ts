import { expect, type Locator, type Page } from "@playwright/test";

/**
 * What plugin commands lead to (M5): a form a plugin opens (named by its title, OK or Cancel), the
 * preview of a plan a plugin proposes ("Plan: <title>", its
 * operations as a list of checkboxes, Run or Cancel) and the report of a plugin task ("Report: <title>", a table
 * with Copy and Close). Plugin commands themselves are items of the file menu and of More.
 */
export class PluginDialogs {
  readonly #page: Page;

  constructor(page: Page) {
    this.#page = page;
  }

  form(title: string): Locator {
    return this.#page.getByRole("dialog", { name: title, exact: true });
  }

  /** A field of a plugin form shows `value`. */
  async expectField(title: string, label: string, value: string): Promise<void> {
    await expect(this.form(title).getByLabel(label, { exact: true })).toHaveValue(value);
  }

  async fillField(title: string, label: string, value: string): Promise<void> {
    await this.form(title).getByLabel(label, { exact: true }).fill(value);
  }

  /** OK refused: the field is marked invalid with `problem` as its description; the form stays. */
  async expectRefused(title: string, label: string, problem: string): Promise<void> {
    const field = this.form(title).getByLabel(label, { exact: true });
    await expect(field).toHaveAttribute("aria-invalid", "true");
    await expect(field).toHaveAccessibleDescription(problem);
  }

  async confirmForm(title: string): Promise<void> {
    await this.form(title).getByRole("button", { name: "OK", exact: true }).click();
  }

  /** The form opened for a page: the focus is on none of its controls. */
  async expectFormUnfocused(title: string): Promise<void> {
    await expect(this.form(title)).toBeFocused();
  }

  async cancelForm(title: string): Promise<void> {
    await this.form(title).getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(this.form(title)).toBeHidden();
  }

  plan(title: string): Locator {
    return this.#page.getByRole("dialog", { name: `Plan: ${title}`, exact: true });
  }

  /** The plan's operations as the preview lists them. */
  async expectOperations(title: string, operations: readonly string[]): Promise<void> {
    const list = this.plan(title).getByRole("list");
    await expect(list.getByRole("listitem")).toHaveText([...operations]);
  }

  /** The rows of the preview with a checkbox named `operation`. */
  #row(title: string, operation: string): Locator {
    const box = this.#page.getByRole("checkbox", { name: operation, exact: true });
    return this.plan(title).getByRole("listitem").filter({ has: box });
  }

  /** Opens the row of an edited file; what stands there then contains each of `details`. */
  async expectDetails(title: string, operation: string, details: readonly string[]): Promise<void> {
    const row = this.#row(title, operation);
    await row.getByRole("button", { name: /^Details of / }).click();
    for (const text of details) await expect(row).toContainText(text);
  }

  /** What a screen reader says of the checkbox of an operation after its name contains each of `texts`. */
  async expectSaid(title: string, operation: string, texts: readonly string[]): Promise<void> {
    const box = this.plan(title).getByRole("checkbox", { name: operation, exact: true });
    for (const text of texts) await expect(box).toHaveAccessibleDescription(new RegExp(escapeRegExp(text)));
  }

  /** The preview counts exactly these under "Show" (the first is all operations). */
  async expectFilters(title: string, texts: readonly string[]): Promise<void> {
    const group = this.plan(title).getByRole("group", { name: "Show", exact: true });
    await expect(group.getByRole("button")).toHaveText([...texts]);
  }

  /** Narrows the preview by one of the counts under "Show"; the list has `count` operations then. */
  async showOnly(title: string, filter: string, count: number): Promise<void> {
    const button = this.plan(title).getByRole("button", { name: filter, exact: true });
    await button.click();
    await expect(button).toHaveAttribute("aria-pressed", "true");
    await this.expectOperationCount(title, count);
  }

  async expectOperationCount(title: string, count: number): Promise<void> {
    const name = count === 1 ? "1 operation" : `${count} operations`;
    await expect(this.plan(title).getByRole("list", { name, exact: true })).toBeVisible();
  }

  /** What a folder's files have in common, said above them; `folder` is the text of its heading. */
  async expectInCommon(title: string, folder: string, texts: readonly string[]): Promise<void> {
    const heading = this.#page.getByRole("heading", { name: folder, exact: true });
    const row = this.plan(title).getByRole("listitem").filter({ has: heading });
    for (const text of texts) await expect(row).toContainText(text);
  }

  /** Puts the focus on the checkbox of an operation. */
  async focusOperation(title: string, operation: string): Promise<void> {
    await this.plan(title).getByRole("checkbox", { name: operation, exact: true }).focus();
  }

  async press(key: string): Promise<void> {
    await this.#page.keyboard.press(key);
  }

  async expectFocused(title: string, role: "checkbox" | "button", name: string): Promise<void> {
    await expect(this.plan(title).getByRole(role, { name, exact: true })).toBeFocused();
  }

  /** Which operations of the plan are ticked, by their texts. */
  async expectTicked(title: string, ticked: Readonly<Record<string, boolean>>): Promise<void> {
    for (const [name, checked] of Object.entries(ticked))
      await expect(this.plan(title).getByRole("checkbox", { name, exact: true })).toBeChecked({ checked });
  }

  /** The preview never scrolls sideways: neither it nor its list holds anything wider than itself. */
  async expectNoSidewaysScroll(title: string): Promise<void> {
    for (const part of [this.plan(title), this.plan(title).getByRole("list")]) {
      const { scroll, client } = await part.evaluate(
        (element: { scrollWidth: number; clientWidth: number }) => ({
          scroll: element.scrollWidth,
          client: element.clientWidth,
        }),
      );
      expect(scroll).toBeLessThanOrEqual(client);
    }
  }

  /** Unticks an operation of the plan (named by its text), so Run leaves it out. */
  async untick(title: string, operation: string): Promise<void> {
    await this.plan(title).getByRole("checkbox", { name: operation, exact: true }).uncheck();
  }

  async tick(title: string, operation: string): Promise<void> {
    await this.plan(title).getByRole("checkbox", { name: operation, exact: true }).check();
  }

  /** Run, and the core refuses the plan: the preview stays and says why. */
  async runRefused(title: string, reason: string): Promise<void> {
    await this.plan(title).getByRole("button", { name: "Run", exact: true }).click();
    await expect(this.plan(title).getByRole("alert")).toHaveText(reason);
  }

  /** Runs a plan whose preview opened by itself: Run takes nothing in its first moment. */
  async runOpenedPlan(title: string): Promise<void> {
    await expect(this.plan(title)).toBeFocused();
    await this.#page.clock.runFor(1000);
    await this.runPlan(title);
  }

  /** The same in a page with the browser's own clock: presses Run until it takes the press. */
  async runOpenedPlanInTime(title: string): Promise<void> {
    await expect(this.plan(title)).toBeFocused();
    const run = this.plan(title).getByRole("button", { name: "Run", exact: true });
    await expect(async () => {
      if (await run.isVisible()) await run.click({ timeout: 500 });
      await expect(this.plan(title)).toBeHidden({ timeout: 100 });
    }).toPass();
  }

  /** Runs such a plan with an Enter on Run that is held down until the preview is gone. */
  async runOpenedPlanHoldingEnter(title: string): Promise<void> {
    await expect(this.plan(title)).toBeFocused();
    await this.#page.clock.runFor(1000);
    await this.plan(title).getByRole("button", { name: "Run", exact: true }).focus();
    await this.#page.keyboard.down("Enter");
    await expect(this.plan(title)).toBeHidden();
    await this.#page.keyboard.down("Enter");
    await this.#page.keyboard.up("Enter");
  }

  async runPlan(title: string): Promise<void> {
    await this.plan(title).getByRole("button", { name: "Run", exact: true }).click();
    await expect(this.plan(title)).toBeHidden();
  }

  async cancelPlan(title: string): Promise<void> {
    await this.plan(title).getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(this.plan(title)).toBeHidden();
  }

  report(title: string): Locator {
    return this.#page.getByRole("dialog", { name: `Report: ${title}`, exact: true });
  }

  /** The report's column titles and its rows' cells, in order. */
  async expectReportRows(title: string, header: readonly string[], rows: readonly (readonly string[])[]) {
    const table = this.report(title).getByRole("table");
    await expect(table.getByRole("columnheader")).toHaveText([...header]);
    await expect(table.getByRole("row")).toHaveCount(rows.length + 1);
    await expect(table.getByRole("cell")).toHaveText(rows.flat());
  }

  async copyReport(title: string): Promise<void> {
    await this.report(title).getByRole("button", { name: "Copy", exact: true }).click();
  }

  async closeReport(title: string): Promise<void> {
    await this.report(title).getByRole("button", { name: "Close", exact: true }).click();
    await expect(this.report(title)).toBeHidden();
  }
}

function escapeRegExp(text: string): string {
  return text.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
