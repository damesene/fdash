// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { browserDragEnvironment } from "./browser-drag-environment.ts";

/** A drag event carrying files, as the browser sends it when files come from the computer. */
function fileDragEvent(type: string): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  const file = new File(["x"], "x.txt");
  const dataTransfer = {
    types: ["Files"],
    dropEffect: "none",
    items: [{ kind: "file", webkitGetAsEntry: () => null }],
    files: [file],
  };
  Object.assign(event, { clientX: 5, clientY: 6, dataTransfer });
  return event;
}

describe("browserDragEnvironment", () => {
  it("reports files dragged over and dropped on the page until it stops watching", async () => {
    const listener = { over: vi.fn(() => true), leave: vi.fn(), drop: vi.fn() };
    const stop = browserDragEnvironment.watchFileDrags(listener);
    const over = fileDragEvent("dragover");
    document.documentElement.dispatchEvent(over);
    expect(listener.over).toHaveBeenCalledWith(5, 6);
    expect(over.defaultPrevented).toBe(true);
    document.documentElement.dispatchEvent(fileDragEvent("drop"));
    expect(listener.drop).toHaveBeenCalledOnce();
    const items = await (listener.drop.mock.calls[0] as unknown as [number, number, Promise<unknown>])[2];
    expect(items).toMatchObject({ files: [{ folders: [] }], folders: [], unreadable: [] });

    stop();
    document.documentElement.dispatchEvent(fileDragEvent("dragover"));
    document.documentElement.dispatchEvent(fileDragEvent("drop"));
    expect(listener.over).toHaveBeenCalledOnce();
    expect(listener.drop).toHaveBeenCalledOnce();
  });

  it("reports Shift and Ctrl and takes Escape during a drag until it stops watching", () => {
    const listener = { shift: vi.fn(), ctrl: vi.fn(), escape: vi.fn() };
    const stop = browserDragEnvironment.watchKeys(listener);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Control" }));
    window.dispatchEvent(new KeyboardEvent("keyup", { key: "Control" }));
    expect(listener.ctrl.mock.calls).toEqual([[true], [false]]);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Shift" }));
    const escapeKey = new KeyboardEvent("keydown", { key: "Escape", cancelable: true });
    window.dispatchEvent(escapeKey);
    expect(listener.shift).toHaveBeenCalledWith(true);
    expect(listener.escape).toHaveBeenCalledOnce();
    expect(escapeKey.defaultPrevented).toBe(true);
    stop();
    window.dispatchEvent(new KeyboardEvent("keyup", { key: "Shift" }));
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(listener.shift).toHaveBeenCalledOnce();
    expect(listener.escape).toHaveBeenCalledOnce();
  });
});
