import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import { goesWithMain } from "./window-of-tab.ts";

function windows(isDestroyed = false) {
  const main = new EventEmitter();
  const webContents = new EventEmitter();
  const tab = { isDestroyed: () => isDestroyed, close: vi.fn(), webContents };
  goesWithMain(main, tab);
  const pageAsksToStay = () => {
    const event = { preventDefault: vi.fn() };
    webContents.emit("will-prevent-unload", event);
    return event.preventDefault.mock.calls.length === 0;
  };
  return { main, tab, pageAsksToStay };
}

describe("a window with a tab", () => {
  it("closes with the main one, whatever its page says", () => {
    const { main, tab, pageAsksToStay } = windows();
    main.emit("closed");
    expect(tab.close).toHaveBeenCalledOnce();
    expect(pageAsksToStay()).toBe(false);
  });

  it("stays when the user closes it while something typed is on its way", () => {
    expect(windows().pageAsksToStay()).toBe(true);
  });

  it("is left alone when it is gone already", () => {
    const { main, tab } = windows(true);
    main.emit("closed");
    expect(tab.close).not.toHaveBeenCalled();
  });
});
