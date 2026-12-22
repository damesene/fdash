import type { FrameToHost } from "@fdash/contracts";
import { describe, expect, it } from "vitest";
import {
  connect,
  FrameCallError,
  type FrameKeyEvent,
  type FrameMessageEvent,
  type FrameWindow,
} from "./frame-page.ts";

const PATH = { rootId: "media", segments: ["a.txt"] };
const INIT = {
  type: "init",
  protocolVersion: 1,
  pluginId: "text-viewer",
  slot: "viewer",
  theme: { "--fd-fg": "#111" },
  locale: "cs",
  appKeys: ["Escape", "Ctrl+Tab"],
  file: { path: PATH, displayName: "a.txt" },
};

function fakeWindow() {
  const sent: FrameToHost[] = [];
  const parent = { postMessage: (message: FrameToHost) => sent.push(message) };
  const style: Record<string, string> = {};
  let onMessage: (event: FrameMessageEvent) => void = () => undefined;
  let onKey: (event: FrameKeyEvent) => void = () => undefined;
  const view: FrameWindow = {
    parent,
    addEventListener: (type: string, listener: never) => {
      if (type === "message") onMessage = listener;
      else onKey = listener;
    },
    document: {
      documentElement: {
        style: {
          setProperty: (name, value) => {
            style[name] = value;
          },
        },
      },
    },
  };
  const fromParent = (data: unknown) => onMessage({ data, source: parent });
  const key = (code: string, mods: Partial<FrameKeyEvent> = {}) => {
    let prevented = false;
    onKey({
      code,
      ctrlKey: false,
      altKey: false,
      shiftKey: false,
      metaKey: false,
      ...mods,
      preventDefault: () => {
        prevented = true;
      },
    });
    return prevented;
  };
  return { view, sent, style, fromParent, onMessage: (event: FrameMessageEvent) => onMessage(event), key };
}

describe("connect", () => {
  it("says ready, takes init from the parent only and applies the theme", async () => {
    const page = fakeWindow();
    const connecting = connect(page.view);
    expect(page.sent).toEqual([{ type: "ready", protocolVersion: 1 }]);
    page.onMessage({ data: { ...INIT, pluginId: "evil" }, source: {} });
    page.fromParent({ ...INIT, protocolVersion: 2 });
    page.fromParent(INIT);
    const connected = await connecting;
    expect(connected).toMatchObject({
      pluginId: "text-viewer",
      slot: "viewer",
      locale: "cs",
      file: INIT.file,
    });
    expect(page.style).toEqual({ "--fd-fg": "#111" });
    page.fromParent({ type: "theme", theme: { "--fd-fg": "#eee" } });
    expect(page.style).toEqual({ "--fd-fg": "#eee" });
  });

  it("calls fdash and validates the result of the method called", async () => {
    const page = fakeWindow();
    const connecting = connect(page.view);
    page.fromParent(INIT);
    const connected = await connecting;
    const url = connected.fileUrl(PATH);
    expect(page.sent.at(-1)).toEqual({ type: "rpc.call", id: 0, method: "file.url", params: { path: PATH } });
    page.fromParent({ type: "rpc.result", id: 0, result: { url: "https://x/cap", expiresInSeconds: 60 } });
    await expect(url).resolves.toEqual({ url: "https://x/cap", expiresInSeconds: 60 });
    const bad = connected.call("stat", { path: PATH });
    page.fromParent({ type: "rpc.result", id: 1, result: { url: "no entry" } });
    await expect(bad).rejects.toMatchObject({ code: "PROTOCOL_ERROR" });
    const refused = connected.call("stat", { path: PATH });
    page.fromParent({ type: "rpc.error", id: 2, error: { code: "PERMISSION_DENIED", message: "No" } });
    await expect(refused).rejects.toBeInstanceOf(FrameCallError);
  });

  it("forwards only the keys fdash owns, and hands focus back", async () => {
    const page = fakeWindow();
    const connecting = connect(page.view);
    page.fromParent(INIT);
    const connected = await connecting;
    expect(page.key("Escape")).toBe(true);
    expect(page.key("Tab", { ctrlKey: true })).toBe(true);
    expect(page.key("KeyA")).toBe(false);
    expect(page.key("ControlLeft", { ctrlKey: true })).toBe(false);
    connected.giveBackFocus();
    expect(page.sent.slice(1)).toEqual([
      { type: "key", code: "Escape", ctrl: false, alt: false, shift: false, meta: false },
      { type: "key", code: "Tab", ctrl: true, alt: false, shift: false, meta: false },
      { type: "focus.leave" },
    ]);
  });

  it("tells listeners about another file and the focus", async () => {
    const page = fakeWindow();
    const connecting = connect(page.view);
    page.fromParent(INIT);
    const connected = await connecting;
    const seen: string[] = [];
    connected.onFile((file) => seen.push(file.displayName));
    connected.onFocus(() => seen.push("focus"));
    page.fromParent({ type: "file.show", file: { path: PATH, displayName: "b.txt" } });
    page.fromParent({ type: "focus.enter" });
    expect(seen).toEqual(["b.txt", "focus"]);
  });
});
