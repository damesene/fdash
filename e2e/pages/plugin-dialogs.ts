import { expect, type Locator, type Page } from "@playwright/test";

/**
 * What plugin commands lead to (M5): the preview of a plan a plugin proposes ("Plan: <title>", its
 * operations as a list of checkboxes, Run or Cancel) and the report of a plugin task ("Report: <title>", a table
 * with Copy and Close). Plugin commands themselves are items of the file menu and of More.
 */
export class PluginDialogs {
  readonly #page: Page;

  constructor(page: Page) {
    this.#page = page;
  }

  plan(title: string): Locator {
    return this.#page.getByRole("dialog", { name: `Plan: ${title}`, exact: true });
  }

  /** The plan's operations as the preview lists them. */
  async expectOperations(title: string, operations: readonly string[]): Promise<void> {
    const list = this.plan(title).getByRole("list");
    await expect(list.getByRole("listitem")).toHaveText([...operations]);
  }

  /** Unticks an operation of the plan (named by its text), so Run leaves it out. */
  async untick(title: string, operation: string): Promise<void> {
    await this.plan(title).getByRole("checkbox", { name: operation, exact: true }).uncheck();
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
