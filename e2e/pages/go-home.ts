import { expect, type Locator } from "@playwright/test";
import type { FilePanel } from "./file-panel.ts";
import type { SingleLayout } from "./single-layout.ts";

/**
 * The Go home button of a path row (owner decision 2026-12-22): next to the bookmark button, it
 * opens the folder set with "Set as home" in the row's panel; disabled while none is set, its name
 * then saying so ("Go home: no home folder set ...").
 */
export class GoHome {
  readonly #scope: Locator;
  readonly #press: (target: Locator) => Promise<void>;

  /** `scope` holds one path row (a panel, or the single layout's main area); `press` a click or a tap. */
  constructor(scope: Locator, press: (target: Locator) => Promise<void> = (target) => target.click()) {
    this.#scope = scope;
    this.#press = press;
  }

  get button(): Locator {
    return this.#scope.getByRole("button", { name: /^Go home/ });
  }

  /** No home folder is set: the button is disabled and its name says why. */
  async expectDisabled(): Promise<void> {
    await expect(this.button).toBeDisabled();
    await expect(this.button).toHaveAccessibleName(/^Go home: no home folder set/);
  }

  async expectEnabled(): Promise<void> {
    await expect(this.button).toBeEnabled();
    await expect(this.button).toHaveAccessibleName("Go home");
  }

  async press(): Promise<void> {
    await this.#press(this.button);
  }
}

/** The Go home button of a panel's path row (desktop). */
export function panelGoHome(panel: FilePanel): GoHome {
  return new GoHome(panel.region);
}

/** The Go home button of the shown tab's path row on a phone (pressed with a finger). */
export function singleGoHome(single: SingleLayout): GoHome {
  return new GoHome(single.main, (target) => single.touch.tap(target));
}
