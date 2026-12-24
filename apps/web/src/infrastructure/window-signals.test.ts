import type { WindowSignal } from "@fdash-app/web-core";
import { describe, expect, it } from "vitest";
import { onWindowSignal, type SignalWindow } from "./window-signals.ts";

/** A window whose focus and visibility the test sets, with its events. */
function fakeWindow(start: { focused?: boolean; visibility?: DocumentVisibilityState } = {}) {
  const target = new EventTarget();
  const page = Object.assign(new EventTarget(), {
    focused: start.focused ?? true,
    visibilityState: start.visibility ?? "visible",
    hasFocus: () => page.focused,
  });
  const view = Object.assign(target, { document: page }) as unknown as SignalWindow;
  const signals: WindowSignal[] = [];
  const stop = onWindowSignal((signal) => signals.push(signal), view);
  return {
    signals,
    stop,
    send(type: "blur" | "focus", focused: boolean) {
      page.focused = focused;
      target.dispatchEvent(new Event(type));
    },
    show(visibility: DocumentVisibilityState) {
      page.visibilityState = visibility;
      page.dispatchEvent(new Event("visibilitychange"));
    },
  };
}

describe("onWindowSignal", () => {
  it("reports the window losing and getting the focus, and being hidden and shown", () => {
    const { signals, send, show, stop } = fakeWindow();
    send("blur", false);
    show("hidden");
    show("visible");
    send("focus", true);
    expect(signals).toEqual(["blurred", "hidden", "shown", "focused"]);
    stop();
    send("blur", false);
    show("hidden");
    expect(signals).toHaveLength(4);
  });

  it("does not report a blur that only moved the focus into a frame of the page", () => {
    const { signals, send } = fakeWindow();
    send("blur", true);
    send("focus", true);
    expect(signals).toEqual(["focused"]);
  });

  it("reports at once a page that starts hidden and without the focus", () => {
    expect(fakeWindow({ focused: false, visibility: "hidden" }).signals).toEqual(["blurred", "hidden"]);
    expect(fakeWindow().signals).toEqual([]);
  });
});
