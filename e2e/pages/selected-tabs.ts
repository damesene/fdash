import type { Locator } from "@playwright/test";
import { waitFrames } from "./frames.ts";

/** The tab strip as `selectedTabsWhileTimePasses` watches it (the e2e code has no DOM types). */
interface WatchedStrip {
  querySelector(selector: string): { getAttribute(name: string): string | null } | null;
  readonly ownerDocument: {
    readonly defaultView: {
      readonly MutationObserver: new (
        callback: () => void,
      ) => {
        observe(
          target: unknown,
          options: { subtree: boolean; childList: boolean; attributes: boolean },
        ): void;
        disconnect(): void;
      };
    };
  };
}

/**
 * The names of every tab `strip` showed as selected from now on, while `ms` pass on the page's
 * clock (a glide, a timer) and the browser renders what that changed; recorded in the page.
 */
export async function selectedTabsWhileTimePasses(strip: Locator, ms: number): Promise<string[]> {
  const watch = await strip.evaluateHandle((element: WatchedStrip) => {
    const selected = '[role="tab"][aria-selected="true"]';
    const names = new Set<string>();
    const read = () => names.add(element.querySelector(selected)?.getAttribute("aria-label") ?? "");
    read();
    const observer = new element.ownerDocument.defaultView.MutationObserver(read);
    observer.observe(element, { subtree: true, childList: true, attributes: true });
    return { names, observer };
  });
  await strip.page().clock.runFor(ms);
  await waitFrames(strip.page(), 3);
  return watch.evaluate((watching) => {
    watching.observer.disconnect();
    return [...watching.names];
  });
}
