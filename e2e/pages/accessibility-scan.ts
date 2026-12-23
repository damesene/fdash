import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, type TestInfo } from "@playwright/test";

/** The WCAG levels the scan checks: 2.2 AA and everything below it (decisions-log 2026-12-23). */
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

/**
 * Rules switched off, each with its reason and the item of docs/progress/m6-accessibility.md that
 * tracks it. Empty: every rule of the levels above runs.
 */
const DISABLED_RULES: Readonly<Record<string, string>> = {};

/**
 * Rules that run everywhere but on the elements named, each with its reason and item. Kept to
 * single elements so a rule never goes quiet for the rest of the page.
 */
const RULE_EXCEPTIONS: readonly {
  readonly rule: string;
  readonly skip: string[];
  readonly reason: string;
}[] = [
  {
    rule: "label-content-name-mismatch",
    // A file list row is named by its file name, the visible label it starts with; its size, date
    // and count are its description (m6-accessibility item 11, L9). The jobs button is named by
    // its visible "All jobs" or "Jobs" and its counts in words, its badges being the numbers.
    // A menu item's shortcut hint is announced as its `aria-keyshortcuts`, not as its name.
    skip: [
      '[role="option"]',
      'button[aria-label^="All jobs"]',
      'button[aria-label^="Jobs"]',
      "[aria-keyshortcuts]",
    ],
    reason:
      "names start with the visible label; axe counts metadata, badges and shortcut hints as label text (L9)",
  },
];

/**
 * An automated accessibility scan with axe-core (docs/testing.md "Accessibility scans"): the page
 * as it is now, in the state a test brought it to, against WCAG 2.2 AA. Violations fail the test
 * with their rule, impact and elements. Colour contrast axe cannot decide (text over a gradient or
 * an image) is attached to the report for a look, without failing: the theme tokens' contrast is
 * proven by `theme-tokens.test.ts`.
 */
export class AccessibilityScan {
  readonly #page: Page;
  readonly #info: TestInfo;

  constructor(page: Page, info: TestInfo) {
    this.#page = page;
    this.#info = info;
  }

  /** Scans the page; `state` names what is shown, for the report. */
  async expectNoViolations(state: string): Promise<void> {
    const results = await new AxeBuilder({ page: this.#page })
      .withTags(TAGS)
      .disableRules([...Object.keys(DISABLED_RULES), ...RULE_EXCEPTIONS.map((exception) => exception.rule)])
      .analyze();
    for (const exception of RULE_EXCEPTIONS) {
      let scoped = new AxeBuilder({ page: this.#page }).withRules([exception.rule]);
      for (const selector of exception.skip) scoped = scoped.exclude(selector);
      results.violations.push(...(await scoped.analyze()).violations);
    }
    const contrast = results.incomplete.filter((rule) => rule.id === "color-contrast");
    if (contrast.length > 0) {
      await this.#info.attach(`${state}: contrast axe could not decide`, {
        body: JSON.stringify(
          contrast.flatMap((rule) =>
            rule.nodes.map((node) => ({ target: node.target, why: node.failureSummary })),
          ),
          null,
          2,
        ),
        contentType: "application/json",
      });
    }
    const found = results.violations.map((rule) => ({
      rule: rule.id,
      impact: rule.impact,
      help: rule.help,
      elements: rule.nodes.map((node) => ({ target: node.target.join(" "), why: node.failureSummary })),
    }));
    expect(found, `accessibility violations in ${state}`).toEqual([]);
  }
}
