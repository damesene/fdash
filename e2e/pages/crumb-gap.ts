import { expect, type Locator } from "@playwright/test";

interface Edges {
  readonly left: number;
  readonly right: number;
}

/** A crumb button as measured in the page (the e2e code has no DOM types). */
interface CrumbElement {
  getBoundingClientRect(): Edges;
  readonly firstElementChild: { getBoundingClientRect(): Edges } | null;
}

/** Where a crumb's button and its text start and end. */
function measure(element: CrumbElement) {
  const box = element.getBoundingClientRect();
  const text = (element.firstElementChild ?? element).getBoundingClientRect();
  return { left: box.left, right: box.right, textLeft: text.left, textRight: text.right };
}

/**
 * The root crumb's `/` joins the crumb after it (owner decision 2026-12-21): the root is padded on
 * the left only, so the space between its `/` and the next crumb's text is only the space inside
 * that crumb before its text, the same a separator gets after it. The root adds none of its own.
 */
export async function expectRootCrumbJoins(
  crumbs: Locator,
  rootName: string,
  nextName: string,
): Promise<void> {
  const root = crumbs.getByRole("button", { name: rootName, exact: true });
  const next = crumbs.getByRole("button", { name: nextName, exact: true });
  const [rootBox, nextBox] = await Promise.all([root.evaluate(measure), next.evaluate(measure)]);
  const ownSpace = nextBox.textLeft - nextBox.left;
  const gap = nextBox.textLeft - rootBox.textRight;
  expect(gap, "space between the root's / and the next crumb").toBeGreaterThanOrEqual(0);
  expect(gap, "space between the root's / and the next crumb").toBeLessThanOrEqual(ownSpace + 1);
}
