import { expect, type Page } from "@playwright/test";

/**
 * Plain HTTP on the LAN (not a secure context), where the browser has no `crypto.randomUUID` but
 * still has `crypto.getRandomValues`. The e2e server runs on 127.0.0.1, which browsers treat as
 * secure, so the method is removed before the app's scripts run.
 */
export class InsecureContext {
  readonly #page: Page;

  constructor(page: Page) {
    this.#page = page;
  }

  /** Removes `crypto.randomUUID` from the next page loads on. */
  async removeRandomUuid(): Promise<void> {
    await this.#page.addInitScript(`Reflect.deleteProperty(Crypto.prototype, "randomUUID");`);
  }

  /** Proves the loaded page really runs without `crypto.randomUUID`. */
  async expectRandomUuidMissing(): Promise<void> {
    expect(await this.#page.evaluate<string>("typeof crypto.randomUUID")).toBe("undefined");
    expect(await this.#page.evaluate<string>("typeof crypto.getRandomValues")).toBe("function");
  }
}
