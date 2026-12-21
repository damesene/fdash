import { type ElementHandle, expect, type Locator, type Page } from "@playwright/test";
import type { Touch } from "./touch.ts";

/** What the checks read from a control (the e2e code has no DOM types). */
interface Styled {
  readonly ownerDocument: {
    readonly defaultView: { getComputedStyle(element: unknown): { readonly boxShadow: string } } | null;
  };
}

/**
 * The press veil every button and menu item shows while it is held (owner decision 2026-12-21,
 * `press-feedback.ts`): an inset shadow over its background, gone at rest.
 */
async function veil(control: ElementHandle): Promise<string> {
  return control.evaluate(
    (element: Styled) => element.ownerDocument.defaultView?.getComputedStyle(element).boxShadow ?? "",
  );
}

async function expectVeil(control: ElementHandle, shown: boolean): Promise<void> {
  if (shown) await expect.poll(() => veil(control)).toContain("inset");
  else await expect.poll(() => veil(control)).not.toContain("inset");
}

/** Holds the mouse button on a control: the veil shows; moving off and releasing clicks nothing. */
export async function expectMousePressShows(page: Page, locator: Locator): Promise<void> {
  const control = await locator.elementHandle();
  await expectVeil(control, false);
  const box = await control.boundingBox();
  if (box === null) throw new Error("The control has no box");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await expectVeil(control, true);
  await page.mouse.move(box.x + box.width / 2, box.y - box.height * 4);
  await page.mouse.up();
  await expectVeil(control, false);
}

/**
 * Holds a finger on a control: the veil shows while the finger is down, and goes after the lift
 * (also when the lift opened a sheet over it).
 */
async function expectTouchPressShows(touch: Touch, locator: Locator): Promise<void> {
  // The element itself: what a press opens (a sheet) hides the rest from the accessibility tree.
  const control = await locator.elementHandle();
  await expectVeil(control, false);
  const point = await touch.pointOf(locator);
  await touch.press(point);
  await expectVeil(control, true);
  await touch.release(point);
  await expectVeil(control, false);
}

/** An action bar button of the phone, by its name, held by a finger. */
export async function expectActionPressShows(touch: Touch, actionBar: Locator, name: string): Promise<void> {
  await expectTouchPressShows(touch, actionBar.getByRole("button", { name, exact: true }));
}

/** An item of an open menu (a popup or a sheet), by its name, held by a finger. */
export async function expectMenuItemPressShows(touch: Touch, menu: Locator, name: string): Promise<void> {
  await expectTouchPressShows(touch, menu.getByRole("menuitem", { name, exact: true }));
}
