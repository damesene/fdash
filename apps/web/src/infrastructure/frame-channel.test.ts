// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { connectFrame, themeTokens } from "./frame-channel.ts";

/**
 * An iframe of the document (not attached) with a stand-in for its window (the test DOM loads no frame pages),
 * and a message as if that window had posted it.
 */
function frame() {
  const element = document.createElement("iframe");
  const posted: unknown[] = [];
  const frameWindow = { postMessage: (message: unknown) => posted.push(message) };
  Object.defineProperty(element, "contentWindow", { value: frameWindow });
  const message = (data: unknown, source: unknown) =>
    window.dispatchEvent(Object.assign(new Event("message"), { data, source }));
  return { element, posted, fromFrame: (data: unknown) => message(data, frameWindow), message };
}

describe("connectFrame", () => {
  it("takes messages only from the frame's window", () => {
    const { element, posted, fromFrame, message } = frame();
    const received: unknown[] = [];
    const connection = connectFrame(element, (data) => received.push(data));
    fromFrame("one");
    message("other", window);
    connection.post({ type: "theme" });
    expect(received).toEqual(["one"]);
    expect(posted).toEqual([{ type: "theme" }]);
  });

  // The frame's window object survives a navigation; the page it led to must not get the channel.
  it("closes when the frame loads a second document (M5-7)", () => {
    const { element, posted, fromFrame } = frame();
    const received: unknown[] = [];
    const connection = connectFrame(element, (data) => received.push(data));
    element.dispatchEvent(new Event("load"));
    fromFrame("first page");
    element.dispatchEvent(new Event("load"));
    fromFrame("navigated page");
    connection.post({ type: "init" });
    expect(received).toEqual(["first page"]);
    expect(posted).toEqual([]);
  });

  // The token binds the channel to the first document (frame protocol 2): each page gets its own.
  it("carries a fresh random token per connection", () => {
    const first = connectFrame(frame().element, () => undefined);
    const second = connectFrame(frame().element, () => undefined);
    expect(first.token).toMatch(/^[0-9a-f]{32}$/);
    expect(second.token).not.toBe(first.token);
  });
});

describe("themeTokens", () => {
  it("reads the given custom properties where the element is, leaving out empty ones", () => {
    const root = document.createElement("div");
    root.style.setProperty("--fd-fg", " #111 ");
    root.style.setProperty("--fd-long", "x".repeat(201));
    document.body.append(root);
    try {
      expect(themeTokens(root, ["--fd-fg", "--fd-surface", "--fd-long"])).toEqual({ "--fd-fg": "#111" });
      expect(themeTokens(null, ["--fd-fg"])).toEqual({});
    } finally {
      root.remove();
    }
  });
});
