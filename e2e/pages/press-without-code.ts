import type { Page } from "@playwright/test";

const VIRTUAL_KEYS = { Enter: 13, Escape: 27 } as const;

/**
 * A key as a macro key or a remote desktop sends it: a real key event of the browser whose `code`
 * is empty (no scan code), which Playwright's own keyboard cannot send.
 */
export async function pressWithoutCode(page: Page, key: keyof typeof VIRTUAL_KEYS): Promise<void> {
  const session = await page.context().newCDPSession(page);
  const event = { key, code: "", windowsVirtualKeyCode: VIRTUAL_KEYS[key] };
  await session.send("Input.dispatchKeyEvent", { type: "keyDown", ...event });
  await session.send("Input.dispatchKeyEvent", { type: "keyUp", ...event });
  await session.detach();
}
