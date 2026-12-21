import { expect, type Locator } from "@playwright/test";

/** Where each tab of a strip starts and how wide it is, in order. */
async function edges(tabs: Locator): Promise<{ readonly x: number; readonly width: number }[]> {
  const boxes = await Promise.all((await tabs.all()).map((tab) => tab.boundingBox()));
  return boxes.map((box) => {
    if (box === null) throw new Error("A tab has no box");
    return { x: Math.round(box.x * 10) / 10, width: Math.round(box.width * 10) / 10 };
  });
}

/**
 * Switching the active tab with `switchTab` moves no tab and changes no tab's width (owner
 * 2026-12-21: the active tab's bold title made the tabs after it jump).
 */
export async function expectTabsStayWhenSwitching(
  tabs: Locator,
  active: Locator,
  switchTab: () => Promise<void>,
): Promise<void> {
  await expect(tabs).not.toHaveCount(1);
  // The tabs' default font here may have no bold face (the browser then fakes bold at the same
  // width); a font with a real one makes bold text wider, as on users' devices.
  await tabs.page().addStyleTag({
    content: '[role="tablist"] { font-family: "Liberation Sans", "DejaVu Sans", Arial, sans-serif; }',
  });
  const before = await edges(tabs);
  const activeBefore = await active.getAttribute("aria-label");
  await switchTab();
  await expect(active).not.toHaveAttribute("aria-label", activeBefore ?? "");
  expect(await edges(tabs)).toEqual(before);
}
