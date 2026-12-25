import { expect, type Locator } from "@playwright/test";

/** The parts of a DOM element the covering check reads (the e2e code has no DOM types). */
interface CoveredElement {
  getBoundingClientRect(): { x: number; y: number; width: number; height: number };
  closest(selector: string): unknown;
  contains(other: unknown): boolean;
  readonly ownerDocument: { elementFromPoint(x: number, y: number): unknown };
}

/** The target cannot be reached: it lies in an inert part, and its centre belongs to what covers it. */
export async function expectCovered(target: Locator): Promise<void> {
  const reached = await target.evaluate((element: CoveredElement) => {
    const box = element.getBoundingClientRect();
    const hit = element.ownerDocument.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    return { inert: element.closest("[inert]") !== null, hit: hit !== null && element.contains(hit) };
  });
  expect(reached).toEqual({ inert: true, hit: false });
}
